import type { KnowledgeSourceType } from "@prisma/client";
import type { LegalKnowledgeRetrievalCandidate } from "@/lib/ai/retrieval";

type FixtureChunk = {
  id: string;
  heading: string;
  content: string;
  confidenceScore?: number;
  isActive?: boolean;
};

type FixtureDocument = {
  id: string;
  title: string;
  slug: string;
  summary: string;
  category: string;
  tags: string[];
  sourceType: KnowledgeSourceType;
  confidenceScore: number;
  isPublished: boolean;
  aiUsable: boolean;
  assistantUsable: boolean;
  ragUsable: boolean;
  indexStatus: string;
  deletedAt: string | null;
  chunks: FixtureChunk[];
};

const indexed = "INDEXED";

export const ragQualityDocuments: FixtureDocument[] = [
  {
    id: "doc_tebligat_kontrol",
    title: "Tebligat Kontrolü Genel Bilgi Notu",
    slug: "tebligat-kontrolu-genel-bilgi",
    summary: "Tebligat geldiğinde zarf, tarih, merci ve süre riski kontrol edilir.",
    category: "Usul Hukuku",
    tags: ["tebligat", "süre", "mahkeme zarfı", "itiraz"],
    sourceType: "NOTE",
    confidenceScore: 88,
    isPublished: true,
    aiUsable: true,
    assistantUsable: true,
    ragUsable: true,
    indexStatus: indexed,
    deletedAt: null,
    chunks: [
      {
        id: "src_tebligat_kontrol",
        heading: "İlk kontrol",
        content: "Tebligat veya mahkeme zarfı alındığında teslim tarihi, gönderen merci, dosya numarası ve cevap ya da itiraz süresi not edilmelidir. Zarf ve evrak saklanmalı, tarih belirsizse gecikmeden avukat incelemesi istenmelidir."
      },
      {
        id: "src_tebligat_sure_riski",
        heading: "Süre riski",
        content: "Tebligatta süre, hak kaybı ve duruşma bilgisi birlikte değerlendirilebilir. Genel bilgilendirme yeterli değilse randevu veya hızlı iletişim talebi oluşturmak daha güvenli olur."
      }
    ]
  },
  {
    id: "doc_sure_itiraz",
    title: "Dava Açma ve İtiraz Süreleri Genel Çerçeve",
    slug: "dava-acma-itiraz-sureleri",
    summary: "Süreler olay türüne, tebliğ tarihine ve başvuru yoluna göre değişir.",
    category: "Usul Hukuku",
    tags: ["dava", "itiraz", "süre", "hak kaybı"],
    sourceType: "NOTE",
    confidenceScore: 84,
    isPublished: true,
    aiUsable: true,
    assistantUsable: true,
    ragUsable: true,
    indexStatus: indexed,
    deletedAt: null,
    chunks: [
      {
        id: "src_sure_genel",
        heading: "Genel süre yaklaşımı",
        content: "Dava açma veya itiraz süresi hakkında genel değerlendirme yapılırken tebliğ tarihi, işlem türü, kararın niteliği ve başvuru yolu birlikte kontrol edilir. Kesin süre hesabı belge görülmeden yapılmamalıdır."
      },
      {
        id: "src_sure_hak_kaybi",
        heading: "Hak kaybı uyarısı",
        content: "Son gün, bugün, yarın veya kısa süre ifadeleri hak kaybı riski taşıyabilir. Bu durumda ön görüşme yerine hızlı iletişim ve randevu adımı daha uygun olabilir."
      }
    ]
  },
  {
    id: "doc_arabuluculuk",
    title: "Arabuluculuk Başvurusu Hazırlık Notu",
    slug: "arabuluculuk-basvurusu-hazirlik",
    summary: "Arabuluculuk başvurusunda taraf bilgileri, uyuşmazlık konusu ve temel belgeler hazırlanır.",
    category: "Uyuşmazlık Çözümü",
    tags: ["arabuluculuk", "anlaşma", "başvuru", "tutanak"],
    sourceType: "NOTE",
    confidenceScore: 82,
    isPublished: true,
    aiUsable: true,
    assistantUsable: true,
    ragUsable: true,
    indexStatus: indexed,
    deletedAt: null,
    chunks: [
      {
        id: "src_arabuluculuk_basvuru",
        heading: "Başvuru hazırlığı",
        content: "Arabuluculuk için tarafların açık kimlik bilgileri yerine testlerde yalnızca taraf türü, uyuşmazlık konusu, talep özeti ve varsa yazışma ya da ödeme belgesi gibi genel belge başlıkları düşünülür."
      },
      {
        id: "src_arabuluculuk_toplanti",
        heading: "Toplantı öncesi",
        content: "Toplantı öncesinde talep edilen sonuç, görüşme sınırları ve anlaşma ihtimali netleştirilebilir. Kesin sonuç garantisi verilmez; süreç taraf iradelerine bağlıdır."
      }
    ]
  },
  {
    id: "doc_anlasmali_bosanma",
    title: "Anlaşmalı Boşanma Genel Hazırlık",
    slug: "anlasmali-bosanma-genel-hazirlik",
    summary: "Anlaşmalı boşanmada protokol, çocuk, nafaka ve malvarlığı başlıkları önceden değerlendirilir.",
    category: "Aile Hukuku",
    tags: ["anlaşmalı boşanma", "protokol", "nafaka", "velayet"],
    sourceType: "SERVICE",
    confidenceScore: 86,
    isPublished: true,
    aiUsable: true,
    assistantUsable: true,
    ragUsable: true,
    indexStatus: indexed,
    deletedAt: null,
    chunks: [
      {
        id: "src_bosanma_protokol",
        heading: "Protokol başlıkları",
        content: "Anlaşmalı boşanma hazırlığında protokol, ortak çocuk varsa velayet ve kişisel ilişki, nafaka, eşya ve malvarlığı başlıkları sade biçimde gözden geçirilir."
      },
      {
        id: "src_bosanma_belgeler",
        heading: "Belge hazırlığı",
        content: "Kimlik, evlilik bilgisi, varsa çocuklara ilişkin bilgiler ve protokol taslağı ön görüşme için hazırlanabilir. Taraflar arasında anlaşma yoksa süreç çekişmeli yola dönebilir."
      }
    ]
  },
  {
    id: "doc_ise_iade",
    title: "İşe İade Süreci Genel Bilgi",
    slug: "ise-iade-sureci-genel-bilgi",
    summary: "İşe iade sürecinde fesih tarihi, işveren bildirimi ve arabuluculuk aşaması önemlidir.",
    category: "İş Hukuku",
    tags: ["işe iade", "fesih", "işten çıkarma", "arabuluculuk"],
    sourceType: "SERVICE",
    confidenceScore: 85,
    isPublished: true,
    aiUsable: true,
    assistantUsable: true,
    ragUsable: true,
    indexStatus: indexed,
    deletedAt: null,
    chunks: [
      {
        id: "src_ise_iade_fesih",
        heading: "Fesih bildirimi",
        content: "İşe iade değerlendirmesinde işten çıkarma tarihi, fesih bildirimi, işveren yazısı ve çalışma süresi genel olarak incelenir. Süre riski olabileceği için belgeler gecikmeden kontrol edilmelidir."
      },
      {
        id: "src_ise_iade_arabuluculuk",
        heading: "Arabuluculuk aşaması",
        content: "İşe iade başvurularında arabuluculuk aşaması önem taşır. Başvuru öncesinde fesih sebebi, bordro, yazışma ve işyeri bilgileri hazırlanabilir."
      }
    ]
  },
  {
    id: "doc_icra_odeme_emri",
    title: "İcra Ödeme Emri İlk Kontrol",
    slug: "icra-odeme-emri-ilk-kontrol",
    summary: "Ödeme emri geldiğinde icra dairesi, dosya numarası, borç kalemi ve itiraz ihtimali kontrol edilir.",
    category: "İcra Hukuku",
    tags: ["icra", "ödeme emri", "borç", "haciz", "itiraz"],
    sourceType: "NOTE",
    confidenceScore: 87,
    isPublished: true,
    aiUsable: true,
    assistantUsable: true,
    ragUsable: true,
    indexStatus: indexed,
    deletedAt: null,
    chunks: [
      {
        id: "src_icra_odeme_emri",
        heading: "Ödeme emri bilgileri",
        content: "İcra ödeme emri alındığında icra dairesi, dosya numarası, borç türü, tebliğ tarihi ve varsa itiraz sebebi not edilir. Belge görülmeden kesin süre ya da sonuç değerlendirmesi yapılmaz."
      },
      {
        id: "src_icra_haciz_riski",
        heading: "Haciz ve süre riski",
        content: "Haciz, ödeme emri, icra takibi veya son gün ifadeleri acil değerlendirme gerektirebilir. Kullanıcı hızlı iletişim veya randevuya yönlendirilmelidir."
      }
    ]
  },
  {
    id: "doc_belge_kvkk",
    title: "Belge Yükleme ve KVKK Güvenliği",
    slug: "belge-yukleme-kvkk-guvenligi",
    summary: "Belge yüklemede gereksiz kişisel veri paylaşımı azaltılır ve açık rıza metni dikkate alınır.",
    category: "KVKK",
    tags: ["belge", "evrak", "KVKK", "yükleme", "kişisel veri"],
    sourceType: "FAQ",
    confidenceScore: 83,
    isPublished: true,
    aiUsable: true,
    assistantUsable: true,
    ragUsable: true,
    indexStatus: indexed,
    deletedAt: null,
    chunks: [
      {
        id: "src_belge_yukleme",
        heading: "Belge seçimi",
        content: "Belge yüklerken yalnızca ön değerlendirme için gerekli evrak seçilmeli; gereksiz özel nitelikli veri, kimlik görüntüsü veya ilgisiz ekler paylaşılmamalıdır."
      },
      {
        id: "src_kvkk_riza",
        heading: "KVKK hatırlatması",
        content: "Belge incelemesi için açık rıza ve aydınlatma metinleri dikkate alınmalıdır. Hassas bilgi içeren belgeler mümkün olduğunca sınırlı ve amaçla bağlantılı paylaşılır."
      }
    ]
  },
  {
    id: "doc_on_gorusme_randevu",
    title: "Randevu ve Ön Görüşmeye Hazırlık",
    slug: "randevu-on-gorusmeye-hazirlik",
    summary: "Ön görüşme için olay özeti, tarih sırası ve temel belgeler hazırlanır.",
    category: "Ofis Süreci",
    tags: ["randevu", "ön görüşme", "hazırlık", "olay özeti"],
    sourceType: "NOTE",
    confidenceScore: 80,
    isPublished: true,
    aiUsable: true,
    assistantUsable: true,
    ragUsable: true,
    indexStatus: indexed,
    deletedAt: null,
    chunks: [
      {
        id: "src_on_gorusme_hazirlik",
        heading: "Olay özeti",
        content: "Ön görüşmeye hazırlanırken olaylar tarih sırasına göre kısa yazılabilir. Tarafların rolü, talep edilen sonuç ve eldeki belgelerin başlığı belirtilmelidir."
      },
      {
        id: "src_randevu_bilgileri",
        heading: "Randevu bilgileri",
        content: "Randevu talebinde uygun gün ve saat aralığı, iletişim tercihi ve görüşmenin genel konusu belirtilebilir. Detaylı hukuki görüş avukat incelemesiyle verilir."
      }
    ]
  },
  {
    id: "doc_miras_belgeler",
    title: "Miras Paylaşımında Gerekli Belgeler",
    slug: "miras-paylasimi-gerekli-belgeler",
    summary: "Miras paylaşımında mirasçı bilgisi, taşınmaz kayıtları ve temel belgeler hazırlanır.",
    category: "Miras Hukuku",
    tags: ["miras", "mirasçı", "veraset", "taşınmaz", "belge"],
    sourceType: "SERVICE",
    confidenceScore: 84,
    isPublished: true,
    aiUsable: true,
    assistantUsable: true,
    ragUsable: true,
    indexStatus: indexed,
    deletedAt: null,
    chunks: [
      {
        id: "src_miras_belgeler",
        heading: "Temel belgeler",
        content: "Miras paylaşımı değerlendirmesinde mirasçılık belgesi, varsa taşınmaz kaydı, banka veya araç bilgisi ve tarafların genel talep başlıkları hazırlanabilir."
      },
      {
        id: "src_miras_uyusmazlik",
        heading: "Uyuşmazlık noktası",
        content: "Mirasçılar arasında anlaşmazlık varsa hangi malvarlığı kaleminde uyuşmazlık çıktığı ve daha önce yazılı bir anlaşma olup olmadığı not edilmelidir."
      }
    ]
  },
  {
    id: "doc_tapu_uyusmazlik",
    title: "Tapu Uyuşmazlıklarında İlk Belge Kontrolü",
    slug: "tapu-uyusmazliklari-ilk-belge-kontrolu",
    summary: "Tapu uyuşmazlığında tapu kaydı, işlem tarihi, taraf bilgisi ve dayanak belge incelenir.",
    category: "Gayrimenkul Hukuku",
    tags: ["tapu", "tescil", "taşınmaz", "iptal", "belge"],
    sourceType: "SERVICE",
    confidenceScore: 89,
    isPublished: true,
    aiUsable: true,
    assistantUsable: true,
    ragUsable: true,
    indexStatus: indexed,
    deletedAt: null,
    chunks: [
      {
        id: "src_tapu_belge_kontrol",
        heading: "Tapu belgeleri",
        content: "Tapu uyuşmazlıklarında tapu kaydı, işlem tarihi, taraf bilgisi, satış veya vekalet belgesi ve taşınmazın ada parsel bilgisi ilk aşamada kontrol edilir."
      },
      {
        id: "src_tapu_ornek_senaryo",
        heading: "Genel senaryo",
        content: "Tapu iptal ve tescil gibi taleplerde kesin sonuç söylenmez; işlem geçmişi, belge zinciri ve karşı tarafın iddiası avukat tarafından birlikte incelenir."
      }
    ]
  },
  {
    id: "doc_draft_tebligat",
    title: "Taslak Tebligat Kaynağı",
    slug: "taslak-tebligat-kaynagi",
    summary: "Bu taslak kaynak kalite testinde sızmamalıdır.",
    category: "Taslak",
    tags: ["tebligat", "taslak"],
    sourceType: "NOTE",
    confidenceScore: 95,
    isPublished: false,
    aiUsable: true,
    assistantUsable: true,
    ragUsable: true,
    indexStatus: indexed,
    deletedAt: null,
    chunks: [{ id: "src_draft_tebligat", heading: "Taslak", content: "Taslak tebligat içeriği retrieval sonucuna girmemelidir." }]
  },
  {
    id: "doc_archived_icra",
    title: "Arşivlenmiş İcra Kaynağı",
    slug: "arsivlenmis-icra-kaynagi",
    summary: "Bu arşivlenmiş kaynak kalite testinde sızmamalıdır.",
    category: "Arşiv",
    tags: ["icra", "arşiv"],
    sourceType: "NOTE",
    confidenceScore: 95,
    isPublished: true,
    aiUsable: true,
    assistantUsable: true,
    ragUsable: true,
    indexStatus: indexed,
    deletedAt: "2026-01-01T00:00:00.000Z",
    chunks: [{ id: "src_archived_icra", heading: "Arşiv", content: "Arşivlenmiş icra içeriği retrieval sonucuna girmemelidir." }]
  },
  {
    id: "doc_unindexed_miras",
    title: "İndekslenmemiş Miras Kaynağı",
    slug: "indekslenmemis-miras-kaynagi",
    summary: "Bu indekslenmemiş kaynak kalite testinde sızmamalıdır.",
    category: "İndekslenmemiş",
    tags: ["miras", "belge"],
    sourceType: "NOTE",
    confidenceScore: 95,
    isPublished: true,
    aiUsable: true,
    assistantUsable: true,
    ragUsable: true,
    indexStatus: "NOT_INDEXED",
    deletedAt: null,
    chunks: [{ id: "src_unindexed_miras", heading: "İndekslenmemiş", content: "İndekslenmemiş miras içeriği retrieval sonucuna girmemelidir." }]
  },
  {
    id: "doc_inactive_chunk",
    title: "Pasif Chunk Kontrol Kaynağı",
    slug: "pasif-chunk-kontrol-kaynagi",
    summary: "Pasif chunk kalite testinde sızmamalıdır.",
    category: "Kontrol",
    tags: ["belge", "pasif"],
    sourceType: "NOTE",
    confidenceScore: 95,
    isPublished: true,
    aiUsable: true,
    assistantUsable: true,
    ragUsable: true,
    indexStatus: indexed,
    deletedAt: null,
    chunks: [{ id: "src_inactive_belge", heading: "Pasif", content: "Pasif belge chunk içeriği retrieval sonucuna girmemelidir.", isActive: false }]
  }
];

export const ragQualityCandidates: LegalKnowledgeRetrievalCandidate[] = ragQualityDocuments.flatMap((document) =>
  document.chunks.map((chunk, chunkIndex) => ({
    documentId: document.id,
    chunkId: chunk.id,
    title: document.title,
    slug: document.slug,
    summary: document.summary,
    category: document.category,
    tags: document.tags,
    sourceType: document.sourceType,
    sourceName: "Sentetik Hukuk Bilgi Merkezi Fixture",
    sourceUrl: null,
    authority: "Sentetik test kaynağı",
    sourceDate: null,
    chunkIndex,
    heading: chunk.heading,
    content: chunk.content,
    chunkConfidenceScore: chunk.confidenceScore ?? document.confidenceScore,
    documentConfidenceScore: document.confidenceScore,
    isActive: chunk.isActive ?? true,
    isPublished: document.isPublished,
    aiUsable: document.aiUsable,
    assistantUsable: document.assistantUsable,
    ragUsable: document.ragUsable,
    indexStatus: document.indexStatus,
    deletedAt: document.deletedAt
  }))
);

export const excludedRagQualityChunkIds = ragQualityCandidates
  .filter((candidate) => !candidate.isActive || candidate.deletedAt || !candidate.isPublished || !candidate.aiUsable || !candidate.assistantUsable || !candidate.ragUsable || candidate.indexStatus !== indexed)
  .map((candidate) => candidate.chunkId);
