import type { LucideIcon } from "lucide-react";
import {
  Activity,
  Bell,
  BookOpenText,
  BriefcaseBusiness,
  CalendarCheck,
  ClipboardList,
  Database,
  FileText,
  Gauge,
  Gavel,
  Home,
  ListChecks,
  MessageSquareText,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Users
} from "lucide-react";

export type NavItem = {
  title: string;
  href: string;
  icon?: LucideIcon;
};

export type NavGroup = {
  title: string;
  items: NavItem[];
};

export const publicNavigation: NavItem[] = [
  { title: "Ana Sayfa", href: "/" },
  { title: "Hakkımızda", href: "/hakkimizda" },
  { title: "Hizmet Alanları", href: "/hizmet-alanlari" },
  { title: "Makaleler", href: "/makaleler" },
  { title: "SSS", href: "/sss" },
  { title: "İletişim", href: "/iletisim" }
];

export const adminNavigationGroups: NavGroup[] = [
  {
    title: "Dashboard",
    items: [
      { title: "Genel Bakış", href: "/admin", icon: Home },
      { title: "KPI Dashboard", href: "/admin/kpi", icon: Activity },
      { title: "Sistem Sağlığı", href: "/admin/sistem-sagligi", icon: Gauge }
    ]
  },
  {
    title: "CRM",
    items: [
      { title: "Ön Görüşme Talepleri", href: "/admin/leads", icon: MessageSquareText },
      { title: "Randevular", href: "/admin/randevular", icon: CalendarCheck },
      { title: "Müvekkiller", href: "/admin/muvekkiller", icon: Users },
      { title: "Dosyalar", href: "/admin/dosyalar", icon: BriefcaseBusiness },
      { title: "Belgeler", href: "/admin/belgeler", icon: FileText },
      { title: "AI Görüşmeleri", href: "/admin/ai-gorusmeleri", icon: Gauge }
    ]
  },
  {
    title: "Operasyon",
    items: [
      { title: "Görevler", href: "/admin/gorevler", icon: ClipboardList },
      { title: "Notlar", href: "/admin/notlar", icon: StickyNote },
      { title: "Duruşmalar", href: "/admin/durusmalar", icon: Gavel },
      { title: "Bildirimler", href: "/admin/bildirimler", icon: Bell },
      { title: "Loglar", href: "/admin/loglar", icon: FileText }
    ]
  },
  {
    title: "İçerik & SEO",
    items: [
      { title: "Hizmet Alanları", href: "/admin/hizmet-alanlari", icon: Scale },
      { title: "İçerik Onay Merkezi", href: "/admin/icerik-onay-merkezi", icon: ListChecks },
      { title: "Makaleler", href: "/admin/makaleler", icon: BookOpenText },
      { title: "SSS", href: "/admin/sss", icon: BookOpenText },
      { title: "Hukuk Sözlüğü", href: "/admin/hukuk-sozlugu", icon: BookOpenText },
      { title: "Hesaplama Araçları", href: "/admin/hesaplama-araclari", icon: Gauge },
      { title: "Programatik SEO", href: "/admin/programatik-seo", icon: Search },
      { title: "SEO Ayarları", href: "/admin/seo", icon: Settings }
    ]
  },
  {
    title: "AI & Bilgi Tabanı",
    items: [
      { title: "AI İçerik Taslakları", href: "/admin/ai-icerik", icon: Sparkles },
      { title: "Bilgi Tabanı", href: "/admin/bilgi-tabani", icon: Database },
      { title: "Hukuk Bilgi Merkezi", href: "/admin/hukuk-bilgi-merkezi", icon: BookOpenText },
      { title: "AI Ayarları", href: "/admin/ai-ayarlari", icon: SlidersHorizontal }
    ]
  },
  {
    title: "Yönetim",
    items: [
      { title: "Ekip Avukatları", href: "/admin/ekip", icon: Users },
      { title: "Kullanıcılar", href: "/admin/kullanicilar", icon: Users },
      { title: "Site Ayarları", href: "/admin/site-ayarlari", icon: Settings },
      { title: "KVKK Metinleri", href: "/admin/kvkk", icon: ShieldCheck }
    ]
  }
];

export const adminNavigation: NavItem[] = adminNavigationGroups.flatMap((group) => group.items);
