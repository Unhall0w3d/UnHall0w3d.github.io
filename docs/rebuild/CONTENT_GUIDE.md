# Content guide

Create posts in `src/content/posts/` as Markdown or MDX. Use the existing `YYYY-MM-DD-slug.md` filename convention.

## Front matter

```yaml
---
title: "Inspect CUCM line settings"
description: "Look up a phone’s primary line in CUCM and verify the stored auto-answer setting."
pubDate: 2026-11-28T09:00:00-05:00
pillar: unified-communications
tags: [cucm]
---
```

Every post needs a title, a description of 10–240 characters, a publication timestamp, and one pillar. Choose from `unified-communications`, `automation-tooling`, `local-ai-agents`, `systems-infrastructure`, and `field-log-craft`. The description supplies the archive excerpt and search description, so put the most useful detail first.

Tags are optional. Use up to six unique lowercase slugs containing letters, digits, or hyphens. Prefer established tags and omit the pillar itself. Older posts may retain `legacyCategories` and a `<!--more-->` marker for historical context.

Set `draft: true` to keep a post unpublished. Use `updatedDate` for a substantive revision and `hasTool: true` to include a guide in the archive’s tool filter. For posts with validation details, supply `validation.posture` and `validation.testedOn`. Use `validation.limits` for the scope of the check. See the [post schema](../../src/content.config.ts) for accepted values and image fields.

## Published URLs

The URL uses the calendar date of `pubDate` in America/New_York and the filename slug after its leading date. Include an explicit UTC offset in the timestamp. Preserve the published day and slug when editing a post. If either must change, add a redirect from the previous `.html` URL.

## Images and code

Store repository-hosted images in `public/assets/images`. Use descriptive alternative text:

```md
![CUCM registration summary](/assets/images/registration-summary.png)
```

Use fenced code blocks with a language identifier:

````md
```python
print("signal acquired")
```
````

## Pre-publication check

Run:

```sh
npm run validate
```

This fails if a local link or image is missing, a historical sitemap URL disappears, or the migrated archive count changes unexpectedly.
