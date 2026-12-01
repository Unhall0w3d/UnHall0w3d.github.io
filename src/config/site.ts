export const site = {
  name: "NOC Thoughts",
  title: "NOC Thoughts | Infrastructure, Automation & Local AI",
  tagline:
    "Infrastructure dispatches, preview-first Cisco UC automation, and local multi-GPU agent experiments.",
  description:
    "Infrastructure dispatches, preview-first Cisco UC automation, and local multi-GPU agent experiments—ad-free and lab-verified.",
  url: "https://nocthoughts.com",
  socialImage: {
    path: "/assets/images/noc-thoughts-social-default.png",
    alt: "NOC Thoughts — infrastructure field notes from the signal edge",
    width: 1200,
    height: 630
  },
  author: {
    name: "Kenneth Perry",
    handle: "s1mply-parad0x1cal",
    role: "UC Engineer | Sleep Deprived",
    location: "Syracuse, NY",
    email: "nocthoughts@gmail.com",
    avatar: "/assets/images/author-avatar.webp",
    thumbnail: "/assets/images/author-avatar-thumbnail.webp"
  },
  social: {
    github: "https://github.com/s1mply-parad0x1cal",
    linkedin: "https://www.linkedin.com/in/kperryuc",
    kofi: "https://ko-fi.com/nocthoughts",
    discordUser: "https://discord.com/users/209522975467241472",
    soulYoutube: "https://www.youtube.com/channel/UCIY6AROma4bbum3jk2kfu-w",
    twitter: "https://twitter.com/thoughtsnoc",
    discord: "https://discord.gg/HZYSfpySv6"
  },
  verification: {
    google: "Y1CkVnDQ_3LJT3zEgKbLYIwX2EJP8eMi8xOtjej9Hps",
    bing: "U9DqCCYp_eVCJSUkVJFCWm2e0u13w5g6Pehd0xMe9mo"
  }
} as const;

export const authorSchema = {
  "@type": "Person",
  "@id": new URL("/about.html#author", site.url).href,
  name: site.author.name,
  url: new URL("/about.html", site.url).href,
  sameAs: [site.social.github, site.social.linkedin, site.social.kofi]
};
