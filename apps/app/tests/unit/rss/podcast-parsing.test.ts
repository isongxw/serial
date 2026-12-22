import { describe, expect, it } from "vitest";
import {
  extractTranscriptUrl,
  parseDurationSeconds,
  parseWebsiteRss,
  websiteDataToRssItems,
} from "~/server/rss/parsers/website";

const PODCAST_FEED = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"
  xmlns:podcast="https://podcastindex.org/namespace/1.0">
  <channel>
    <title>Example Podcast</title>
    <link>https://example.com</link>
    <description>Episodes</description>
    <item>
      <title>Episode One</title>
      <guid>ep-1</guid>
      <link>https://example.com/episodes/1</link>
      <pubDate>Tue, 01 Dec 2026 08:00:00 GMT</pubDate>
      <enclosure url="https://cdn.example.com/ep1.mp3" type="audio/mpeg" length="12345" />
      <itunes:duration>01:02:03</itunes:duration>
      <itunes:image href="https://cdn.example.com/ep1.jpg" />
      <podcast:transcript url="https://cdn.example.com/ep1.vtt" type="text/vtt" />
      <description>Show notes</description>
    </item>
    <item>
      <title>Plain article</title>
      <guid>art-1</guid>
      <link>https://example.com/articles/1</link>
      <pubDate>Wed, 02 Dec 2026 08:00:00 GMT</pubDate>
      <description>Just text</description>
    </item>
  </channel>
</rss>`;

describe("podcast feed parsing", () => {
  it("extracts audio enclosure, duration, artwork and transcript", async () => {
    const data = await parseWebsiteRss(PODCAST_FEED);
    const items = websiteDataToRssItems(data);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      id: "ep-1",
      title: "Episode One",
      url: "https://example.com/episodes/1",
      audioUrl: "https://cdn.example.com/ep1.mp3",
      audioDurationSeconds: 3723,
      transcriptUrl: "https://cdn.example.com/ep1.vtt",
      thumbnail: "https://cdn.example.com/ep1.jpg",
    });
    expect(items[1]?.audioUrl).toBeUndefined();
    expect(items[1]?.audioDurationSeconds).toBeUndefined();
    expect(items[1]?.transcriptUrl).toBeUndefined();
  });

  it("parses itunes:duration formats", () => {
    expect(parseDurationSeconds("3723")).toBe(3723);
    expect(parseDurationSeconds("12:34")).toBe(754);
    expect(parseDurationSeconds("1:02:03")).toBe(3723);
    expect(parseDurationSeconds(90)).toBe(90);
    expect(parseDurationSeconds("not-a-duration")).toBeUndefined();
    expect(parseDurationSeconds(undefined)).toBeUndefined();
  });

  it("prefers timestamped transcripts when several are advertised", () => {
    expect(
      extractTranscriptUrl([
        {
          $: {
            url: "https://cdn.example.com/ep.json",
            type: "application/json",
          },
        },
        { $: { url: "https://cdn.example.com/ep.vtt", type: "text/vtt" } },
      ]),
    ).toBe("https://cdn.example.com/ep.vtt");
    expect(
      extractTranscriptUrl({
        $: { url: "https://cdn.example.com/ep.srt", type: "application/srt" },
      }),
    ).toBe("https://cdn.example.com/ep.srt");
    expect(extractTranscriptUrl(undefined)).toBeUndefined();
  });
});
