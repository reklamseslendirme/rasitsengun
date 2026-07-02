export const programmaticServiceAliases: Record<string, string> = {
  "arazi-davasi": "tapu-iptal-ve-tescil",
  "tapu-davasi": "tapu-iptal-ve-tescil",
  "tapu-iptal-ve-tescil-davasi": "tapu-iptal-ve-tescil",
  "miras-paylasimi": "miras-hukuku",
  "bosanma-davasi": "bosanma-davalari",
  "ise-iade-davasi": "ise-iade",
  "kira-tahliye-davasi": "tahliye-davalari",
  "kira-tahliye": "tahliye-davalari"
};

export const serviceCanonicalSlugs: Record<string, string> = {
  "tapu-iptal-ve-tescil": "tapu-iptal-ve-tescil-davasi",
  "miras-hukuku": "miras-paylasimi",
  "bosanma-davalari": "bosanma-davasi",
  "ise-iade": "ise-iade-davasi",
  "tahliye-davalari": "kira-tahliye-davasi"
};
