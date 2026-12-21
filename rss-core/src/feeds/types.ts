export type FeedFormat = "xml" | "json";

export interface NormalizedItem {
  externalId: string;
  url: string;
  title: string;
  author: string | null;
  publisher: string;
  domain: string;
  excerpt: string;
  bodyHtml: string;
  image: string;
  categories: string[];
  publishedAt: string;
  isTruncated: boolean;
}

export interface NormalizedFeed {
  format: FeedFormat;
  url: string;
  title: string;
  siteUrl: string;
  items: NormalizedItem[];
}

export interface DiscoveredFeed {
  url: string;
  title: string;
  format: FeedFormat;
}

export type FeedErrorCode =
  | "invalid_url"
  | "forbidden_origin"
  | "method_not_allowed"
  | "feed_too_large"
  | "html_not_feed"
  | "not_a_feed"
  | "unsafe_xml"
  | "invalid_xml"
  | "feed_not_found"
  | "rate_limited"
  | "too_many_redirects"
  | "upstream_http_error"
  | "upstream_challenged"
  | "upstream_network_error"
  | "upstream_timeout";

export interface ApiErrorBody {
  error: {
    code: FeedErrorCode;
    message: string;
    upstreamStatus?: number;
  };
}
