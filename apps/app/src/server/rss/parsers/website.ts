import Parser from "rss-parser";
import { z } from "zod";
import {
  buildConditionalHeaders,
  parseHttpHeaders,
} from "../calculateNextFetch";
import {
  BASE_FEED_CUSTOM_FIELDS,
  baseFeedSchema,
  extractRssMetadata,
} from "../types";
import { readFeedHttp } from "../feedHttp";
import { boundFeedItems } from "../feedBounds";
import type { DatabaseFeed } from "~/server/db/schema";
import type {
  ConditionalHeaders,
  FeedFetchMetadata,
  FeedFetchResult,
  NewFeedDetails,
  RSSContent,
} from "../types";
import { captureException, logError } from "~/server/logger";
import { workerPool } from "~/lib/workerPool";

const MAX_OG_IMAGE_FETCHES_PER_FEED = 8;
const OG_IMAGE_FETCH_CONCURRENCY = 2;

function getLongestString(...strings: Array<string | undefined>) {
  return strings.reduce((acc: string, cur) => {
    if (!cur) return acc;
    if (cur.length > acc.length) return cur;
    return acc;
  }, "");
}

const parser = new Parser({
  customFields: {
    feed: [...BASE_FEED_CUSTOM_FIELDS],
    item: [
      "description",
      ["media:content", "mediaContent"],
      ["media:thumbnail", "mediaThumbnail"],
      "enclosure",
      // Podcast namespaces (iTunes + Podcasting 2.0)
      ["itunes:duration", "itunesDuration"],
      ["itunes:image", "itunesImage"],
      ["podcast:transcript", "podcastTranscript"],
    ],
  },
});

const mediaObjectSchema = z
  .object({
    $: z.object({
      url: z.string().optional(),
      medium: z.string().optional(),
      type: z.string().optional(),
    }),
  })
  .optional();

const enclosureSchema = z
  .object({
    url: z.string().optional(),
    type: z.string().optional(),
  })
  .optional();

export const websiteItemSchema = z.object({
  creator: z.string().optional(),
  title: z.string(),
  link: z.string(),
  pubDate: z.string().optional(),
  "content:encoded": z.string().optional(),
  description: z.string().optional(),
  content: z.string().optional(),
  contentSnippet: z.string().optional(),
  isoDate: z.string().optional(),
  updated: z.string().optional(),
  // ID fields
  guid: z.string().optional(),
  id: z.string().optional(),
  // Image fields
  mediaContent: mediaObjectSchema,
  mediaThumbnail: mediaObjectSchema,
  enclosure: enclosureSchema,
  // Podcast fields. rss-parser returns namespaced tags as either a plain
  // string, an attribute object ({ $: {...}, _: text }) or an array of those
  // when the tag repeats (e.g. multiple podcast:transcript entries).
  itunesDuration: z.unknown().optional(),
  itunesImage: z.unknown().optional(),
  podcastTranscript: z.unknown().optional(),
});

const AUDIO_FILE_PATTERN =
  /\.(?:mp3|m4a|m4b|aac|ogg|oga|opus|flac|wav)(?:$|[?#])/i;

/** Reads a URL from rss-parser's attribute objects / strings / arrays. */
function readUrlCandidate(value: unknown, keys: string[]): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : undefined;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const candidate = readUrlCandidate(entry, keys);
      if (candidate) return candidate;
    }
    return undefined;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const attributes = record.$ as Record<string, unknown> | undefined;
    for (const source of [attributes, record]) {
      if (!source) continue;
      for (const key of keys) {
        const raw = source[key];
        if (typeof raw === "string" && raw.trim()) return raw.trim();
      }
    }
  }
  return undefined;
}

function extractItunesImage(item: z.infer<typeof websiteItemSchema>) {
  return readUrlCandidate(item.itunesImage, ["href", "url"]);
}

function extractAudioUrl(item: z.infer<typeof websiteItemSchema>) {
  const enclosure = item.enclosure;
  if (enclosure?.url) {
    const type = (enclosure.type ?? "").toLowerCase();
    if (
      type.startsWith("audio/") ||
      (!type && AUDIO_FILE_PATTERN.test(enclosure.url))
    ) {
      return enclosure.url;
    }
  }
  const media = item.mediaContent?.$;
  if (media?.url) {
    const type = (media.type ?? "").toLowerCase();
    if (type.startsWith("audio/") || media.medium === "audio") {
      return media.url;
    }
  }
  return undefined;
}

/** Parses itunes:duration ("HH:MM:SS", "MM:SS" or seconds) into whole seconds. */
export function parseDurationSeconds(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.round(value));
  }
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) return Math.round(Number(trimmed));
  const parts = trimmed.split(":");
  if (parts.length > 3 || parts.some((part) => !/^\d+(?:\.\d+)?$/.test(part))) {
    return undefined;
  }
  const seconds = parts.reduce((total, part) => total * 60 + Number(part), 0);
  return Math.round(seconds);
}

/**
 * Picks the best podcast:transcript URL. VTT/SRT/JSON transcripts carry
 * timestamps and are preferred over plain text.
 */
export function extractTranscriptUrl(value: unknown): string | undefined {
  const candidates: Array<{ url: string; type: string }> = [];
  const visit = (entry: unknown) => {
    if (Array.isArray(entry)) {
      entry.forEach(visit);
      return;
    }
    if (!entry || typeof entry !== "object") return;
    const record = entry as Record<string, unknown>;
    const attributes = (record.$ ?? record) as Record<string, unknown>;
    const url = typeof attributes.url === "string" ? attributes.url.trim() : "";
    const type =
      typeof attributes.type === "string" ? attributes.type.toLowerCase() : "";
    if (url) candidates.push({ url, type });
  };
  visit(value);
  if (candidates.length === 0) return undefined;
  const preferred = [
    "text/vtt",
    "application/x-subrip",
    "application/srt",
    "application/json",
    "text/plain",
  ];
  for (const mime of preferred) {
    const match = candidates.find((candidate) => candidate.type === mime);
    if (match) return match.url;
  }
  return candidates[0]?.url;
}

function extractThumbnail(
  item: z.infer<typeof websiteItemSchema>,
): string | undefined {
  // Podcast episode artwork (itunes:image href)
  const itunesImage = extractItunesImage(item);
  if (itunesImage) {
    return itunesImage;
  }

  // Try media:thumbnail first
  if (item.mediaThumbnail?.$.url) {
    return item.mediaThumbnail.$.url;
  }

  // Try media:content if it's an image
  if (item.mediaContent?.$.url) {
    const type = item.mediaContent.$.type ?? "";
    const medium = item.mediaContent.$.medium ?? "";
    if (type.startsWith("image/") || medium === "image") {
      return item.mediaContent.$.url;
    }
  }

  // Try enclosure if it's an image
  if (item.enclosure?.url && item.enclosure.type?.startsWith("image/")) {
    return item.enclosure.url;
  }

  // Try to extract first image from content:encoded or content
  const htmlContent =
    item["content:encoded"] || item.content || item.description || "";
  const imgMatch = htmlContent.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (imgMatch?.[1]) {
    return imgMatch[1];
  }

  return undefined;
}

async function fetchOgImage(url: string): Promise<string | undefined> {
  try {
    const response = await readFeedHttp(url, {
      maxBodyBytes: 256 * 1024,
      totalDurationMs: 3_000,
    });

    if (!response.ok) return undefined;

    const html = response.text;

    // Try og:image meta tag
    const ogImageMatch = html.match(
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
    );
    if (ogImageMatch?.[1]) {
      return ogImageMatch[1];
    }

    // Try alternate format (content before property)
    const ogImageAltMatch = html.match(
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
    );
    if (ogImageAltMatch?.[1]) {
      return ogImageAltMatch[1];
    }

    return undefined;
  } catch {
    return undefined;
  }
}

export const websiteSchema = baseFeedSchema.extend({
  items: websiteItemSchema.array(),
  image: z
    .object({
      link: z.string(),
      url: z.string(),
      title: z.string(),
    })
    .optional(),
  title: z.string(),
  description: z.string().optional(),
  generator: z.string().optional(),
  link: z.string().optional(),
  lastBuildDate: z.string().optional(),
});

export async function getWebsiteFeedIfMatches(
  rssString: string,
  url: string,
): Promise<NewFeedDetails | null> {
  const rssData = await parser.parseString(rssString);

  const {
    data: websiteData,
    success: websiteSuccess,
    error,
  } = websiteSchema.safeParse(rssData);

  if (websiteSuccess) {
    return {
      url: url,
      platform: "website",
      name: websiteData.title,
      imageUrl: websiteData.image?.url,
    };
  } else {
    logError(error);
  }

  return null;
}

/** Parses raw RSS/Atom XML with the website+podcast field schema. */
export async function parseWebsiteRss(rssString: string) {
  const rssData = await parser.parseString(rssString);
  return websiteSchema.parse(rssData);
}

/** Maps parsed website/podcast items into the shared RSSContent shape. */
export function websiteDataToRssItems(
  data: z.infer<typeof websiteSchema>,
): RSSContent[] {
  return data.items.flatMap((item) => {
    const id = item.guid || item.id;

    if (!id) return [];

    return [
      {
        id,
        title: item.title,
        publishedDate: item.pubDate || item.isoDate || item.updated || "",
        url: item.link,
        author: item.creator ?? "",
        thumbnail: extractThumbnail(item),
        content: getLongestString(
          item["content:encoded"],
          item.content,
          item.description,
        ),
        contentSnippet: item.contentSnippet,
        audioUrl: extractAudioUrl(item),
        audioDurationSeconds: parseDurationSeconds(item.itunesDuration),
        transcriptUrl: extractTranscriptUrl(item.podcastTranscript),
      } satisfies RSSContent,
    ];
  });
}

export async function fetchWebsiteFeedData(
  feed: DatabaseFeed,
  cached?: ConditionalHeaders,
): Promise<FeedFetchResult | null> {
  try {
    const feedResponse = await readFeedHttp(feed.url, {
      headers: cached ? buildConditionalHeaders(cached) : undefined,
    });

    if (feedResponse.status === 304) {
      return {
        notModified: true,
        fetchMetadata: parseHttpHeaders(feedResponse),
      };
    }

    if (!feedResponse.ok) {
      throw new Error(
        `Failed to fetch website feed: ${feedResponse.status} ${feedResponse.statusText}`,
      );
    }
    const data = await parseWebsiteRss(feedResponse.text);

    // Build fetch metadata from HTTP headers and RSS elements
    const fetchMetadata: FeedFetchMetadata = {
      ...parseHttpHeaders(feedResponse),
      ...extractRssMetadata(data),
    };

    const items = boundFeedItems(websiteDataToRssItems(data));

    const metadataCandidates = items
      .flatMap((item, position) =>
        item.thumbnail ? [] : [{ itemIndex: position, item }],
      )
      .slice(0, MAX_OG_IMAGE_FETCHES_PER_FEED);

    for await (const { itemIndex, thumbnail } of workerPool(
      metadataCandidates,
      OG_IMAGE_FETCH_CONCURRENCY,
      async (candidate) => ({
        itemIndex: candidate.itemIndex,
        thumbnail: await fetchOgImage(candidate.item.url),
      }),
    )) {
      if (thumbnail && items[itemIndex]) {
        items[itemIndex].thumbnail = thumbnail;
      }
    }

    return {
      id: feed.id,
      title: data.title,
      url: data.link ?? new URL(feed.url).origin,
      items,
      fetchMetadata,
    };
  } catch (e) {
    captureException(e, {
      context: "website-feed-fetch",
      feedId: feed.id,
      url: feed.url,
    });
    logError("Error fetching website feed data for URL =", feed.url);
    logError(e);
    return null;
  }
}
