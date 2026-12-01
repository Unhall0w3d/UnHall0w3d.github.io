---
title: "Privacy Policy"
description: "How NOC Thoughts handles visitor privacy: zero advertising networks, zero analytics trackers, local browser preferences, and static GitHub Pages delivery."
sitemap: false
permalink: /privacypolicy.html
---

NOC Thoughts (<https://nocthoughts.com>) is a static engineering publication maintained by Kenneth Perry. This policy describes what data is—and is not—collected when you read articles, download field tools, or run browser experiments on this site.

*Last updated: November 30, 2026.*

## No Advertising or Analytics Trackers

NOC Thoughts runs **zero display advertising networks** (such as Google AdSense), **zero third-party behavioral analytics scripts** (such as Google Analytics), and **zero cross-site tracking pixels**. Reading articles, searching the site via `⌘K`, and running Signal Lab instruments do not transmit telemetry to third-party marketing or analytics providers.

Site search is powered by build-time Pagefind WebAssembly indices served directly from `nocthoughts.com` and executed locally inside your browser. All fonts are self-hosted on this origin.

## Static Hosting & Standard Server Logs

This website is statically compiled and hosted on **GitHub Pages**. When your browser requests pages or downloadable archives from `nocthoughts.com`, GitHub's infrastructure processes standard HTTP request metadata—such as your IP address, user-agent string, requested URL, and timestamp—for content delivery, abuse prevention, and operational security in accordance with the [GitHub Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement). NOC Thoughts does not operate custom backend servers or visitor databases.

## Local Browser Storage (No Tracking Cookies)

NOC Thoughts does not set tracking or advertising cookies. To remember optional interface state on your own device, the site uses standard browser `localStorage` keys that remain strictly local to your browser and are never transmitted to NOC Thoughts:

- **Theme preference (`noc-thoughts.theme`)**: Remembers your chosen visual palette (`aftertone`, `paper`, `polar`, or `⌘K` unlockable palettes).
- **Ambient player state**: Remembers your selected track, loop toggle, and volume level.
- **Signal Lab progress**: Stores local-only instrument state (such as logged stations in *Aftertone*).

You can clear these entries at any time through your browser's site-data settings.

## Opt-In Media & Outbound Links

- **Ambient Audio Player (YouTube IFrame API)**: The persistent ambient player stays dormant on page load and makes **no** requests to YouTube until you explicitly press Play. Starting playback loads the embedded audio stream from `https://www.youtube.com`, which is governed by Google's privacy policy.
- **External Links & Voluntary Support**: Articles, footer navigation, and the Operator profile link to external sites not operated by NOC Thoughts—including [GitHub](https://github.com/s1mply-parad0x1cal), [LinkedIn](https://www.linkedin.com/in/kperryuc), Credly badge verification pages, and voluntary reader support via [Ko-fi](https://ko-fi.com/nocthoughts). If you follow an external link or choose to support the blog on Ko-fi, any information you provide on that external service is governed by its own privacy policy and terms.

## Changes to This Policy

If the technical architecture of NOC Thoughts changes in a way that affects visitor privacy, this page will be updated in the public repository alongside the corresponding site build.

## Contact

Questions regarding this policy can be directed to:

**Kenneth Perry**  
[nocthoughts@gmail.com](mailto:nocthoughts@gmail.com)
