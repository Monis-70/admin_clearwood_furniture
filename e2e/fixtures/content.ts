import {
  BLOCK_REGISTRY,
  blockRegistryManifest,
  publishSchemaFor,
  referencesIn,
} from '../../src/contracts/shared/cms/blockRegistry';
import type {
  BannerPlacement,
  BlockType,
  DeviceVisibility,
  FaqVisibility,
  NavigationMenuKey,
  PageAction,
  PagePublicationState,
  PageStatus,
  PageType,
} from '../../src/contracts/shared/enums';
import {
  ASSISTED_ENQUIRY_FORM_SETTING,
  TYPICAL_ETA_DAYS_SETTING,
  blockCreateSchema,
  blockReorderSchema,
  blockUpdateSchema,
  pageCreateSchema,
  pageScheduleSchema,
  pageUpdateSchema,
} from '../../src/contracts/shared/schemas/cms';
import type { ProductCardDto, ProductImageDto } from '../../src/contracts/shared/types/storefront';
import type {
  AnnouncementRow,
  BannerRow,
  BannerStats,
  BlockTypeInfo,
  CmsPage,
  FaqCategoryRow,
  FaqRow,
  HelpArticleRow,
  HelpCategoryNode,
  MenuItemRow,
  MenuRow,
  OpeningHours,
  PageBlock,
  PageRevision,
  SiteSettings,
  StoreRow,
  TestimonialRow,
} from '../../src/features/content/api';
import { endpoints } from '../../src/lib/api/endpoints';
import type { FakeAccount, FakeApi, FakeReply } from '../fake-api';

import { NOW, ago, ahead, all, mediaUrl, narrow, notFound, paginate, recorded } from './kit';
import {
  ADMINS,
  BRANDS,
  CATEGORIES,
  CUSTOMERS,
  PRODUCTS,
  categoryById,
  productById,
  type ProductRef,
} from './reference';

/*
 * The fixture world for the `content` registry module: CMS pages and their blocks, banners,
 * announcements, FAQs, the help centre, testimonials, stores, navigation menus and the site
 * settings. Ids line up with the sibling worlds: media ids are assets of the system world's
 * library (`med_bn_winter_desktop`, `med_workshop`…), collections are the catalog's (`col_*`), and
 * the audit log's `pg_3`, `bnr_1`, `bnr_2` are the pages and banners it describes. The preview
 * payload draws each media id as `mediaUrl(<id without med_>)`.
 */

/** The storefront's public address (the API's SITEMAP_BASE_URL in production). */
const SITE = 'https://www.clearwood.in';

const med = (seed: string): string => `med_${seed}`;
/** An id list as the API stores it in a `...Json` column. */
const idList = (ids: readonly string[]): string => JSON.stringify(ids);
const lines = (...rows: string[]): string => rows.join('\n');
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const isPast = (iso: string | null): boolean => iso !== null && Date.parse(iso) <= NOW.getTime();
const isFuture = (iso: string | null): boolean => iso !== null && Date.parse(iso) > NOW.getTime();
const inWindow = (startsAt: string | null, endsAt: string | null): boolean =>
  !isFuture(startsAt) && (endsAt === null || isFuture(endsAt));
const adminName = (id: string): string => ADMINS.find((admin) => admin.id === id)?.name ?? id;
const customer = (id: string) => CUSTOMERS.find((entry) => entry.id === id)!;
const live = (product: ProductRef): boolean => product.stage <= 2;

/**
 * Collections the content links to. The catalog world owns them (catalog.ts); these are their ids,
 * names and members as the blocks, menu items and banner targets use them.
 */
const COLLECTIONS: readonly { id: string; slug: string; name: string; live: boolean }[] = [
  { id: 'col_1', slug: 'living-room', name: 'Living room', live: true },
  { id: 'col_2', slug: 'winter-sale', name: 'Winter sale', live: true },
  { id: 'col_3', slug: 'new-arrivals', name: 'New arrivals', live: true },
  { id: 'col_4', slug: 'diwali-deals-2026', name: 'Diwali deals 2026', live: false },
  { id: 'col_6', slug: 'work-from-home-corners', name: 'Work-From-Home Corners', live: true },
  { id: 'col_8', slug: 'handcrafted-heritage', name: 'Handcrafted Heritage', live: true },
  { id: 'col_9', slug: 'republic-day-sale-2027', name: 'Republic Day Sale 2027', live: false },
  { id: 'col_10', slug: 'best-sellers', name: 'Best Sellers', live: true },
  { id: 'col_24', slug: 'christmas-hosting', name: 'Christmas Hosting', live: true },
  {
    id: 'col_25',
    slug: 'pongal-and-sankranti-2027',
    name: 'Pongal and Sankranti 2027',
    live: false,
  },
  { id: 'col_26', slug: 'clearance-last-pieces', name: 'Clearance: Last Pieces', live: true },
  { id: 'col_29', slug: 'wedding-season-bedroom', name: 'Wedding Season Bedroom', live: true },
];

const COLLECTION_MEMBERS: Readonly<Record<string, readonly string[]>> = {
  col_1: ['prd_1', 'prd_3', 'prd_21', 'prd_20', 'prd_49', 'prd_19', 'prd_5', 'prd_52'],
  col_4: ['prd_26', 'prd_43', 'prd_27', 'prd_64', 'prd_59', 'prd_42'],
  col_6: ['prd_44', 'prd_13', 'prd_61', 'prd_45', 'prd_32'],
  col_9: ['prd_2', 'prd_17', 'prd_26', 'prd_38', 'prd_56'],
  col_10: ['prd_1', 'prd_26', 'prd_8', 'prd_38', 'prd_21', 'prd_13', 'prd_61', 'prd_43'],
  col_24: ['prd_26', 'prd_43', 'prd_27', 'prd_19', 'prd_63'],
  col_25: ['prd_57', 'prd_25'],
  col_29: ['prd_7', 'prd_39', 'prd_55', 'prd_8', 'prd_56', 'prd_9', 'prd_25', 'prd_57'],
};

/** Collection artwork in the media library (the system world's `med_col_*`). */
const COLLECTION_ART: Readonly<Record<string, string>> = {
  col_2: 'med_col_winter',
  col_4: 'med_col_festive',
};

/** The products a collection resolves to (rule-based ones approximated by their rule). */
function collectionMembers(id: string): string[] {
  const listed = COLLECTION_MEMBERS[id];
  if (listed) return [...listed];
  switch (id) {
    case 'col_3':
      return PRODUCTS.slice(50, 62).map((p) => p.id);
    case 'col_8':
      return PRODUCTS.filter((p) => ['brd_jodhpur', 'brd_saharanpur'].includes(p.brandId)).map(
        (p) => p.id,
      );
    case 'col_2':
    case 'col_26':
      return PRODUCTS.filter((p) => p.mrpPaise !== null).map((p) => p.id);
    default:
      return [];
  }
}

/* ------------------------------------------------------------------------------------- world */

type BannerRecord = BannerRow & { createdAt: string };
type HelpCategoryRecord = Omit<HelpCategoryNode, 'children'>;

interface ContentWorld {
  pages: CmsPage[];
  revisions: Record<string, PageRevision[]>;
  banners: BannerRecord[];
  announcements: AnnouncementRow[];
  faqCategories: FaqCategoryRow[];
  faqs: FaqRow[];
  helpCategories: HelpCategoryRecord[];
  helpArticles: HelpArticleRow[];
  testimonials: TestimonialRow[];
  stores: StoreRow[];
  menus: MenuRow[];
  menuItems: MenuItemRow[];
  settings: SiteSettings;
  /** Blocks created during the test so far (their ids are `blk_new_<n>`). */
  blocksCreated: number;
}

/** A fresh world per registration, so one test's writes never leak into another's. */
function createWorld(): ContentWorld {
  return {
    pages: buildPages(),
    revisions: buildRevisions(),
    banners: buildBanners(),
    announcements: buildAnnouncements(),
    faqCategories: buildFaqCategories(),
    faqs: buildFaqs(),
    helpCategories: buildHelpCategories(),
    helpArticles: buildHelpArticles(),
    testimonials: buildTestimonials(),
    stores: buildStores(),
    menus: buildMenus(),
    menuItems: buildMenuItems(),
    settings: buildSettings(),
    blocksCreated: 0,
  };
}

/* ------------------------------------------------------------------------------------- pages */

type BlockOptions = Partial<Omit<PageBlock, 'id' | 'type' | 'position' | 'config'>>;
type BlockSpec = [type: BlockType, config: Record<string, unknown>, options?: BlockOptions];

function blocksOf(pageId: string, specs: readonly BlockSpec[]): PageBlock[] {
  const key = pageId.replace(/^pg_/, '');
  return specs.map(([type, config, options], position) => ({
    id: `blk_${key}_${position + 1}`,
    type,
    position,
    isActive: true,
    deviceVisibility: 'ALL',
    config,
    rawConfig: null,
    startsAt: null,
    endsAt: null,
    anchorId: null,
    cssClass: null,
    ...options,
  }));
}

type PageSpec = Pick<CmsPage, 'id' | 'slug' | 'title' | 'updatedAt'> &
  Partial<Omit<CmsPage, 'id' | 'slug' | 'title' | 'updatedAt' | 'type' | 'status' | 'blocks'>> & {
    type: PageType;
    status: PageStatus;
    blocks?: readonly BlockSpec[];
  };

function pageOf({ blocks = [], ...fields }: PageSpec): CmsPage {
  return {
    isSystem: false,
    noIndex: false,
    publishedAt: null,
    scheduledAt: null,
    expiresAt: null,
    template: null,
    excerpt: null,
    heroMediaId: null,
    ogMediaId: null,
    seoTitle: null,
    seoDescription: null,
    seoKeywords: null,
    canonicalUrl: null,
    viewCount: 0,
    version: 1,
    ...fields,
    blocks: blocksOf(fields.id, blocks),
  };
}

/** A RICH_TEXT config as the API stores it (sanitised markup, alignment filled in). */
const prose = (html: string, maxWidthPx?: number): Record<string, unknown> =>
  maxWidthPx ? { html, align: 'LEFT', maxWidthPx } : { html, align: 'LEFT' };

/** pg_1: the storefront homepage, one block of every type in the registry. */
function homeBlocks(): BlockSpec[] {
  return [
    [
      'USP_STRIP',
      {
        items: [
          { title: 'Free delivery in Bengaluru', subtitle: 'On orders above ₹30,000' },
          {
            title: 'Built to order in solid wood',
            subtitle: 'Sheesham, teak and mango, never particle board',
          },
          { title: 'Three-year warranty', subtitle: 'On every frame and joint' },
          { title: 'No-cost EMI', subtitle: 'Up to 12 months on leading cards' },
        ],
      },
    ],
    [
      'HERO_SLIDER',
      {
        slides: [
          {
            mediaId: 'med_cat_bedroom_banner',
            altText: 'A carved sheesham king bed dressed in marigold and white linen',
            headline: 'Furnish your first home together',
            subheadline:
              'Wedding-season picks for the bedroom and dining room, delivered before the big day.',
            ctaLabel: 'See the wedding edit',
            ctaUrl: '/wedding-season-furniture',
          },
          {
            mediaId: 'med_bn_winter_desktop',
            mobileMediaId: 'med_bn_winter_mobile',
            altText: 'Teak sofa with wool throws by a window: winter sale, up to 25% off',
            headline: 'Winter sale: up to 25% off, 10 to 31 December',
            subheadline: 'Sofas, beds and dining sets in sheesham and teak, installed free.',
            ctaLabel: 'Get early access',
            ctaUrl: '/winter-sale-2026',
            textHex: '#FFFFFF',
          },
          {
            mediaId: 'med_workshop',
            altText: 'Artisans hand-carving sheesham panels in the Jodhpur workshop',
            headline: 'Made in our own workshops since 2009',
            subheadline:
              'Every joint cut, glued and finished by our own carpenters in Bengaluru and Jodhpur.',
            ctaLabel: 'Our story',
            ctaUrl: '/about-us',
            textHex: '#FDF8F0',
          },
        ],
        autoplayMs: 6000,
        showDots: true,
      },
    ],
    [
      'CATEGORY_CIRCLES',
      {
        title: 'Shop by room',
        categoryIds: [
          'cat_living',
          'cat_bedroom',
          'cat_dining',
          'cat_study',
          'cat_outdoor',
          'cat_decor',
        ],
        showLabels: true,
      },
    ],
    [
      'COUNTDOWN_DEAL',
      {
        collectionId: 'col_2',
        headline: 'Winter sale: up to 25% off',
        subheadline: 'Three weeks of our lowest prices on sheesham and teak, until 31 December.',
        endsAt: ahead(24, 13.5),
        limit: 8,
      },
      { startsAt: ahead(2, 13.5), endsAt: ahead(24, 13.5), anchorId: 'winter-sale' },
    ],
    [
      'PRODUCT_CAROUSEL',
      {
        title: 'Bestsellers this winter',
        subtitle: 'What Bengaluru, Mumbai and Hyderabad ordered most in November.',
        productIds: ['prd_1', 'prd_26', 'prd_8', 'prd_38', 'prd_21', 'prd_13', 'prd_61', 'prd_43'],
        limit: 12,
        showViewAll: true,
      },
    ],
    [
      'FEATURED_COLLECTION',
      { collectionId: 'col_1', title: 'The living room edit', limit: 8, showViewAll: true },
    ],
    [
      'BANNER_SPLIT',
      {
        panels: [
          {
            mediaId: 'med_p10_lifestyle',
            headline: 'Dining tables that seat the whole family',
            subheadline: 'Six-, eight- and twelve-seaters in sheesham and teak.',
            ctaLabel: 'Shop dining',
            ctaUrl: '/dining',
          },
          {
            mediaId: 'med_p22_angle',
            headline: 'Beds with room for everything',
            subheadline: 'Hydraulic storage that lifts with one hand.',
            ctaLabel: 'Shop beds',
            ctaUrl: '/beds',
          },
        ],
      },
    ],
    [
      'PRODUCT_GRID',
      {
        title: 'New in the bedroom',
        subtitle: 'Queen and king beds, wardrobes and bedside tables added this season.',
        productIds: [],
        categoryId: 'cat_bedroom',
        limit: 8,
        columns: 4,
      },
    ],
    [
      'IMAGE_WITH_TEXT',
      {
        mediaId: 'med_workshop',
        imagePosition: 'LEFT',
        headline: 'Nothing here is bought in and re-badged',
        body: 'ClearWood began in 2009 with four carpenters in a shed in Peenya. Today 180 craftspeople in Bengaluru and Jodhpur cut, join, carve and finish every piece that carries our name. Owning the workshops means we choose the timber, season it ourselves and fix anything that is not right, instead of raising a ticket with a supplier three states away.',
        ctaLabel: 'Read our story',
        ctaUrl: '/about-us',
      },
    ],
    [
      'BRAND_STRIP',
      {
        title: 'Made with India’s finest craft houses',
        brandIds: BRANDS.map((brand) => brand.id),
      },
    ],
    [
      'TESTIMONIALS',
      { title: 'What our customers say', testimonialIds: [], featuredOnly: true, limit: 6 },
    ],
    [
      'VIDEO_EMBED',
      {
        url: 'https://www.youtube-nocookie.com/embed/3kV9qTfXo2M',
        posterMediaId: 'med_p64_detail',
        caption: 'From log to dining table: six weeks in our Jodhpur workshop',
        autoplay: false,
      },
      { deviceVisibility: 'DESKTOP_ONLY' },
    ],
    [
      'BANNER_FULL',
      {
        mediaId: 'med_p2_lifestyle',
        altText: 'A family on an L-shaped acacia sectional sofa',
        headline: 'No-cost EMI on orders above ₹25,000',
        subheadline: 'Up to 12 months on HDFC, ICICI, SBI and Axis cards. No paperwork.',
        ctaLabel: 'See payment options',
        ctaUrl: '/payment-options',
      },
      { deviceVisibility: 'MOBILE_ONLY' },
    ],
    [
      'TRUST_BADGES',
      {
        items: [
          { label: 'Three-year warranty', caption: 'On frames and joinery' },
          { label: 'Free installation', caption: 'On beds, wardrobes and dining sets' },
          { label: 'GST invoice', caption: 'Claim input tax credit on business orders' },
          { label: 'Secure payments', caption: 'UPI, cards, netbanking and EMI' },
        ],
      },
    ],
    [
      'STORE_LOCATOR',
      {
        title: 'Visit an experience centre',
        storeIds: [
          'str_blr_indiranagar',
          'str_mum_lower_parel',
          'str_mum_bandra',
          'str_hyd_jubilee_hills',
          'str_del_kirti_nagar',
          'str_che_anna_nagar',
        ],
        showMap: true,
      },
    ],
    [
      'FAQ_ACCORDION',
      {
        title: 'Questions we are asked most',
        faqIds: ['faq_7', 'faq_10', 'faq_1', 'faq_21', 'faq_17', 'faq_27'],
        limit: 6,
      },
    ],
    [
      'INSTAGRAM_GRID',
      {
        handle: '@clearwood.furnitures',
        title: '#ClearWoodAtHome',
        items: [
          { mediaId: 'med_up_whatsapp', linkUrl: 'https://www.instagram.com/p/C9xK2LmPq1A/' },
          { mediaId: 'med_p1_lifestyle', linkUrl: 'https://www.instagram.com/p/C9vR7TnWs4B/' },
          { mediaId: 'med_p2_lifestyle', linkUrl: 'https://www.instagram.com/p/C9tH1QaZk8C/' },
          { mediaId: 'med_p10_lifestyle', linkUrl: 'https://www.instagram.com/p/C9qB5YeLm2D/' },
          { mediaId: 'med_p14_lifestyle', linkUrl: 'https://www.instagram.com/p/C9nF3UcXp6E/' },
          { mediaId: 'med_p64_lifestyle', linkUrl: 'https://www.instagram.com/p/C9kM8IoVr9F/' },
        ],
      },
    ],
    [
      'LEAD_FORM_CTA',
      {
        leadFormKey: 'bulk-order',
        headline: 'Furnishing an office, hotel or homestay?',
        subheadline:
          'Tell us the rooms and the budget; we send a quote with lead times within two working days.',
        buttonLabel: 'Get a bulk quote',
      },
    ],
    [
      'NEWSLETTER_SIGNUP',
      {
        headline: 'New pieces and private sales, twice a month',
        subheadline: 'No spam. Unsubscribe from any email.',
        buttonLabel: 'Subscribe',
      },
      { isActive: false },
    ],
    ['SPACER', { heightPx: 48, showDivider: true }],
    [
      'RICH_TEXT',
      prose(
        '<h2>Solid wood furniture, made in India</h2><p>ClearWood makes sofas, beds, dining tables, wardrobes and study furniture in seasoned sheesham, teak, mango wood and acacia. Every piece is built to order in our Bengaluru and Jodhpur workshops and delivered with free installation in Bengaluru, Mumbai, Hyderabad, Chennai and Delhi NCR.</p><p>Visit one of our eight experience centres, or call <a href="tel:+918047182200">+91 80 4718 2200</a> to talk to a design consultant.</p>',
        960,
      ),
      { anchorId: 'about-clearwood' },
    ],
    [
      'CUSTOM_HTML',
      {
        html: '<div class="cw-ribbon"><p>Winter sale starts 10 December. <a href="/winter-sale-2026">Subscribers shop a day early</a></p></div>',
      },
      {
        rawConfig: {
          html: '<div class="cw-ribbon" onclick="cwTrack(\'ribbon\')"><p>Winter sale starts 10 December. <a href="/winter-sale-2026">Subscribers shop a day early</a></p><script>window.cwRibbon = true;</script></div>',
        },
        startsAt: ago(2, 21),
        endsAt: ahead(2, 13.5),
        cssClass: 'festive-ribbon',
      },
    ],
  ];
}

const POLICY_COPY = {
  delivery:
    '<h2>Delivery and installation</h2><h3>Where we deliver</h3><p>We deliver to more than 19,000 pincodes. Bengaluru, Mumbai, Hyderabad, Chennai and Delhi NCR are served by our own vans and fitters; everywhere else travels by surface freight with partners we have worked with for years.</p><h3>How long it takes</h3><p>Made-to-order pieces leave the workshop in 3 to 5 weeks. Metro deliveries arrive 3 to 5 days after dispatch, the rest of India in 7 to 12 days. We call the day before to agree a two-hour slot.</p><h3>What it costs</h3><ul><li>Free across Bengaluru on orders above ₹30,000.</li><li>₹1,499 per order in other metros, free above ₹75,000.</li><li>Elsewhere the charge is shown at checkout before you pay.</li></ul><h3>Installation</h3><p>Beds, wardrobes, dining tables and TV units are installed free by our own team, who take the packaging away with them.</p>',
  warranty:
    '<h2>Our warranty</h2><p>Every piece carries a <strong>three-year warranty</strong> on its frame and joinery against manufacturing defects, and one year on hydraulic fittings, drawer runners, hinges and upholstery.</p><h3>What is not covered</h3><ul><li>Water damage, and termite damage in untreated homes.</li><li>Fading from direct sunlight.</li><li>Pieces moved without being dismantled where they are designed to be.</li></ul><h3>Making a claim</h3><p>Send photographs and your order number to care@clearwood.in. In metro cities a technician usually visits within 7 working days.</p>',
  privacy:
    '<h2>Privacy policy</h2><p>This policy explains what ClearWood Furnitures Private Limited collects when you use clearwood.in, why, and the choices you have under the Digital Personal Data Protection Act, 2023.</p><h3>What we collect</h3><p>Your name, phone number, email and delivery address so that we can deliver; your order history; and anonymous information about how the site is used.</p><h3>Payments</h3><p>Card and UPI details go straight to our payment gateway. We never see or store your full card number.</p><h3>Your rights</h3><p>You can ask for a copy of your data, correct it, or ask us to erase what the law does not require us to keep. Write to our grievance officer at privacy@clearwood.in; we reply within 30 days.</p>',
  terms:
    '<h2>Terms and conditions</h2><h3>Orders</h3><p>An order is confirmed once payment is captured. Until then, prices and availability may change.</p><h3>Prices and GST</h3><p>All prices are in Indian rupees and include GST. The tax breakdown appears on your invoice.</p><h3>Natural variation</h3><p>Solid wood varies in grain and tone; a piece that differs slightly from its photograph is not a defect.</p><h3>Jurisdiction</h3><p>These terms are governed by Indian law and the courts of Bengaluru.</p>',
  cancellation:
    '<h2>Cancellation policy</h2><p>You can cancel free of charge until your piece enters production, usually within 48 hours of payment. After that, timber has been cut to your order and a charge of 20% of the order value applies.</p><p>Orders cannot be cancelled once dispatched. Refunds go back to the original payment method within 5 to 7 working days.</p>',
};

function buildPages(): CmsPage[] {
  return [
    pageOf({
      id: 'pg_1',
      slug: 'home',
      title: 'Home',
      type: 'HOME',
      status: 'PUBLISHED',
      isSystem: true,
      publishedAt: ago(418),
      updatedAt: ago(0, 3, 12),
      excerpt: 'Solid wood furniture made in our own workshops, delivered across India.',
      seoTitle: 'Solid wood furniture online in India',
      seoDescription:
        'Sofas, beds, dining tables and wardrobes in sheesham, teak and mango wood, built to order in our own workshops and delivered with free installation.',
      seoKeywords:
        'solid wood furniture, sheesham furniture, teak furniture, furniture online India',
      canonicalUrl: `${SITE}/`,
      viewCount: 284_316,
      version: 47,
      blocks: homeBlocks(),
    }),
    pageOf({
      id: 'pg_2',
      slug: 'warranty',
      title: 'Warranty',
      type: 'POLICY',
      status: 'PUBLISHED',
      isSystem: true,
      publishedAt: ago(418),
      updatedAt: ago(58),
      seoTitle: 'Warranty',
      viewCount: 6_630,
      version: 4,
      blocks: [['RICH_TEXT', prose(POLICY_COPY.warranty)]],
    }),
    pageOf({
      id: 'pg_4',
      slug: 'about-us',
      title: 'About us',
      type: 'STANDARD',
      status: 'PUBLISHED',
      isSystem: true,
      publishedAt: ago(418),
      updatedAt: ago(16, 5),
      excerpt: 'Four carpenters in a Peenya shed in 2009; 180 craftspeople today.',
      heroMediaId: 'med_workshop',
      seoTitle: 'About ClearWood',
      seoDescription: 'We have made solid wood furniture in our own Bengaluru workshop since 2009.',
      viewCount: 18_342,
      version: 9,
      blocks: [
        [
          'IMAGE_WITH_TEXT',
          {
            mediaId: 'med_workshop',
            imagePosition: 'LEFT',
            headline: 'We make furniture, we do not just sell it',
            body: 'ClearWood started in 2009 with four carpenters and a shed in Peenya, Bengaluru. Today 180 craftspeople work across our Bengaluru and Jodhpur workshops, and every sofa frame, bed and dining table that carries our name is cut, joined and finished by them.',
          },
        ],
        [
          'RICH_TEXT',
          prose(
            '<h2>Wood we are willing to name</h2><p>We work in seasoned sheesham, teak, mango wood and acacia, and engineered ply only where ply belongs: in carcasses that must stay square for twenty years. We will always tell you exactly what a piece is made of.</p>',
          ),
        ],
        [
          'IMAGE_WITH_TEXT',
          {
            mediaId: 'med_p64_detail',
            imagePosition: 'RIGHT',
            headline: 'Carved by hand in Jodhpur',
            body: 'Our carving unit in Jodhpur employs 40 artisans from families that have worked sheesham for generations. Every Maharaja and Meher piece passes through their hands before it is finished in Bengaluru.',
            ctaLabel: 'See carved pieces',
            ctaUrl: '/collections/handcrafted-heritage',
          },
        ],
        [
          'TRUST_BADGES',
          {
            items: [
              { label: '25,000+ homes furnished', caption: 'Since 2009' },
              { label: '180 craftspeople', caption: 'In Bengaluru and Jodhpur' },
              { label: 'Three-year warranty', caption: 'On every frame and joint' },
            ],
          },
        ],
        [
          'TESTIMONIALS',
          { title: 'In our customers’ words', testimonialIds: [], featuredOnly: true, limit: 3 },
        ],
      ],
    }),
    pageOf({
      id: 'pg_5',
      slug: 'contact-us',
      title: 'Contact us',
      type: 'STANDARD',
      status: 'PUBLISHED',
      isSystem: true,
      publishedAt: ago(418),
      updatedAt: ago(33),
      seoTitle: 'Contact ClearWood',
      seoDescription: 'Call, write or visit us about an order, a delivery or a custom piece.',
      viewCount: 9_711,
      version: 6,
      blocks: [
        [
          'RICH_TEXT',
          prose(
            '<h2>Talk to us</h2><p>Call <a href="tel:+918047182200">+91 80 4718 2200</a> (Monday to Saturday, 10 am to 8 pm) or write to <a href="mailto:care@clearwood.in">care@clearwood.in</a>. Keep your order number handy; it looks like CW-261204-0012.</p><h3>Registered office</h3><p>ClearWood Furnitures Pvt. Ltd., Plot 14, Peenya Industrial Area Phase 2, Bengaluru 560058. GSTIN 29AABCC1234D1ZP.</p>',
          ),
        ],
        ['STORE_LOCATOR', { title: 'Our experience centres', storeIds: [], showMap: true }],
        [
          'LEAD_FORM_CTA',
          {
            leadFormKey: 'home-interiors',
            headline: 'Book a design consultation',
            subheadline: 'Pick a centre and a time; a design consultant keeps it free for you.',
            buttonLabel: 'Book a consultation',
          },
        ],
      ],
    }),
    pageOf({
      id: 'pg_6',
      slug: 'experience-centres',
      title: 'Visit our experience centres',
      type: 'STANDARD',
      status: 'PUBLISHED',
      publishedAt: ago(150),
      updatedAt: ago(9, 2),
      excerpt: 'Eight centres in six cities, every piece on the floor made in our workshops.',
      heroMediaId: 'med_store_indiranagar',
      seoDescription:
        'Find a ClearWood experience centre in Bengaluru, Mumbai, Hyderabad, Delhi, Chennai or Kochi.',
      viewCount: 12_904,
      version: 11,
      blocks: [
        [
          'BANNER_FULL',
          {
            mediaId: 'med_store_indiranagar',
            altText: 'The ClearWood showroom on 100 Feet Road, Indiranagar, Bengaluru',
            headline: 'Sit on it before you buy it',
            subheadline:
              'Eight experience centres, every piece on the floor built in our own workshops.',
          },
        ],
        ['STORE_LOCATOR', { title: 'Find a centre near you', storeIds: [], showMap: true }],
        [
          'FAQ_ACCORDION',
          { title: 'Visiting us', faqIds: ['faq_27', 'faq_28', 'faq_29'], limit: 6 },
        ],
        [
          'LEAD_FORM_CTA',
          {
            leadFormKey: 'home-interiors',
            headline: 'Want a consultant to yourself?',
            subheadline:
              'Weekends are busy. Book a slot and we keep a design consultant free for you.',
            buttonLabel: 'Book a consultation',
          },
        ],
      ],
    }),
    pageOf({
      id: 'pg_7',
      slug: 'delivery-and-installation',
      title: 'Delivery and installation',
      type: 'POLICY',
      status: 'PUBLISHED',
      isSystem: true,
      publishedAt: ago(418),
      updatedAt: ago(4, 1),
      seoTitle: 'Delivery and installation',
      seoDescription:
        'Where we deliver, how long it takes, what it costs and what installation includes.',
      viewCount: 22_187,
      version: 14,
      blocks: [
        ['RICH_TEXT', prose(POLICY_COPY.delivery)],
        [
          'FAQ_ACCORDION',
          { title: 'Delivery questions', faqIds: [], visibility: 'SHIPPING', limit: 6 },
        ],
      ],
    }),
    pageOf({
      id: 'pg_8',
      slug: 'care-guide-sheesham',
      title: 'Care guide for sheesham furniture',
      type: 'STANDARD',
      status: 'PUBLISHED',
      publishedAt: ago(260),
      updatedAt: ago(12),
      excerpt: 'Dusting, polishing and getting through the monsoon with solid sheesham.',
      seoDescription: 'How to clean, polish and protect sheesham furniture in an Indian climate.',
      seoKeywords: 'sheesham care, wood polish, monsoon furniture care',
      viewCount: 7_466,
      version: 5,
      blocks: [
        [
          'IMAGE_WITH_TEXT',
          {
            mediaId: 'med_p64_detail',
            imagePosition: 'LEFT',
            headline: 'Sheesham ages beautifully if you let it',
            body: 'Sheesham, or Indian rosewood, is dense and naturally oily, which is why grandparents’ almirahs are still standing. A dry cloth, a wax polish twice a year and a little care in the monsoon keep the finish looking new.',
          },
        ],
        [
          'RICH_TEXT',
          prose(
            '<h2>Looking after sheesham</h2><ul><li>Dust with a dry cotton cloth, along the grain.</li><li>Wipe spills at once; never leave a wet glass on the top.</li><li>Keep pieces 30 cm from heaters and out of harsh afternoon sun.</li><li>Polish with a wax-based polish twice a year, never silicone spray.</li></ul><h3>In the monsoon</h3><p>Wood takes up moisture in the rains. A drawer that sticks in July and runs freely in March is normal; keep the room ventilated rather than sealed.</p>',
          ),
        ],
        [
          'VIDEO_EMBED',
          {
            url: 'https://www.youtube-nocookie.com/embed/q3Wf8Lk2NcE',
            caption: 'How to wax-polish a sheesham table in ten minutes',
            autoplay: false,
          },
        ],
        [
          'PRODUCT_CAROUSEL',
          {
            title: 'Care essentials',
            productIds: [],
            categoryId: 'cat_care',
            limit: 4,
            showViewAll: false,
          },
        ],
        ['FAQ_ACCORDION', { title: 'Care questions', faqIds: [], visibility: 'CARE', limit: 5 }],
      ],
    }),
    // A scheduled campaign keeps SCHEDULED after it ran: this one was live 1–17 November.
    pageOf({
      id: 'pg_9',
      slug: 'diwali-sale-2026',
      title: 'Diwali sale 2026',
      type: 'LANDING',
      status: 'SCHEDULED',
      publishedAt: ago(36, 1),
      scheduledAt: ago(36, 1),
      expiresAt: ago(20, 10, 30),
      updatedAt: ago(37, 2),
      heroMediaId: 'med_bn_diwali_desktop',
      ogMediaId: 'med_col_festive',
      seoTitle: 'Diwali sale 2026: up to 30% off solid wood furniture',
      seoDescription: 'Festive prices on sheesham dining sets, beds and sofas, 1 to 16 November.',
      viewCount: 96_418,
      version: 23,
      blocks: [
        [
          'HERO_SLIDER',
          {
            slides: [
              {
                mediaId: 'med_bn_diwali_desktop',
                mobileMediaId: 'med_bn_diwali_mobile',
                altText: 'A living room lit with diyas: up to 30% off sheesham furniture',
                headline: 'Diwali sale: up to 30% off sheesham furniture',
                subheadline: 'Light up your home with solid wood. 1 to 16 November.',
                ctaLabel: 'Shop the festive edit',
                ctaUrl: '/collections/diwali-deals-2026',
                textHex: '#FFF7E6',
              },
            ],
            autoplayMs: 6000,
            showDots: false,
          },
        ],
        [
          'COUNTDOWN_DEAL',
          {
            collectionId: 'col_4',
            headline: 'Dhanteras deals',
            subheadline: 'An extra 10% off dining sets until midnight.',
            endsAt: ago(31),
            limit: 8,
          },
        ],
        [
          'PRODUCT_GRID',
          {
            title: 'Dining sets for the festive table',
            productIds: [],
            categoryId: 'cat_dining_tables',
            limit: 8,
            columns: 4,
          },
        ],
        [
          'BANNER_SPLIT',
          {
            panels: [
              {
                mediaId: 'med_col_festive',
                headline: 'Gifts that outlast the festival',
                ctaLabel: 'Shop gifts',
                ctaUrl: '/collections/diwali-deals-2026',
              },
              {
                mediaId: 'med_p64_front',
                headline: 'The hand-carved Maharaja dining set',
                ctaLabel: 'See the set',
                ctaUrl: '/products/maharaja-hand-carved-sheesham-twelve-seater-dining-set',
              },
            ],
          },
        ],
        [
          'FAQ_ACCORDION',
          { title: 'Sale questions', faqIds: ['faq_8', 'faq_7', 'faq_1'], limit: 3 },
        ],
      ],
    }),
    pageOf({
      id: 'pg_10',
      slug: 'bulk-orders-for-offices',
      title: 'Bulk orders for offices',
      type: 'LANDING',
      status: 'PUBLISHED',
      publishedAt: ago(205),
      updatedAt: ago(2, 6),
      excerpt: 'Project pricing, one point of contact and installation to your schedule.',
      heroMediaId: 'med_p12_front',
      seoTitle: 'Office and hotel furniture in bulk',
      seoDescription:
        'Solid wood desks, storage and seating for offices, hotels and homestays, with project pricing from ten pieces.',
      viewCount: 5_208,
      version: 8,
      blocks: [
        [
          'BANNER_FULL',
          {
            mediaId: 'med_p12_front',
            altText: 'An acacia study desk, the piece offices order most',
            headline: 'Furniture for offices, hotels and homestays',
            subheadline:
              'Project pricing from ten pieces, delivered and installed to your schedule.',
            ctaLabel: 'Request a quote',
            ctaUrl: '/bulk-orders-for-offices#quote',
          },
        ],
        [
          'USP_STRIP',
          {
            items: [
              { title: 'Project pricing', subtitle: 'From ten pieces or ₹5,00,000' },
              {
                title: 'One point of contact',
                subtitle: 'A projects manager from quote to handover',
              },
              { title: 'GST invoices', subtitle: 'Input tax credit on every order' },
              {
                title: 'Installed to schedule',
                subtitle: 'Night and weekend installs for live sites',
              },
            ],
          },
        ],
        [
          'PRODUCT_GRID',
          {
            title: 'Popular for workspaces',
            productIds: ['prd_44', 'prd_13', 'prd_45', 'prd_61', 'prd_43', 'prd_27'],
            limit: 6,
            columns: 3,
          },
        ],
        [
          'TESTIMONIALS',
          {
            title: 'Projects we have furnished',
            testimonialIds: ['tst_9', 'tst_5'],
            featuredOnly: false,
            limit: 2,
          },
        ],
        [
          'LEAD_FORM_CTA',
          {
            leadFormKey: 'bulk-order',
            headline: 'Tell us about your project',
            subheadline:
              'Share the floor plan, the number of seats or rooms and your move-in date.',
            buttonLabel: 'Get a bulk quote',
          },
          { anchorId: 'quote' },
        ],
      ],
    }),
    ...policyPages(),
    // The sparse page: a draft started minutes ago, nothing on it yet.
    pageOf({
      id: 'pg_blank',
      slug: 'wedding-gift-registry',
      title: 'Wedding gift registry',
      type: 'LANDING',
      status: 'DRAFT',
      updatedAt: ago(0, 1, 40),
    }),
    ...campaignPages(),
    ...categoryLandingPages(),
    ...helpAndOtherPages(),
  ];
}

function policyPages(): CmsPage[] {
  const policy = (
    id: string,
    slug: string,
    title: string,
    html: string,
    updatedAt: string,
    viewCount: number,
    version: number,
  ) =>
    pageOf({
      id,
      slug,
      title,
      type: 'POLICY',
      status: 'PUBLISHED',
      isSystem: true,
      publishedAt: ago(418),
      updatedAt,
      seoTitle: title,
      viewCount,
      version,
      blocks: [['RICH_TEXT', prose(html)]],
    });
  return [
    policy('pg_11', 'privacy-policy', 'Privacy policy', POLICY_COPY.privacy, ago(97), 3_115, 3),
    policy(
      'pg_12',
      'terms-and-conditions',
      'Terms and conditions',
      POLICY_COPY.terms,
      ago(97, 1),
      2_874,
      3,
    ),
    policy(
      'pg_13',
      'cancellation-policy',
      'Cancellation policy',
      POLICY_COPY.cancellation,
      ago(58, 2),
      4_019,
      4,
    ),
  ];
}

function campaignPages(): CmsPage[] {
  return [
    // Published on 4 December as an early-access page; the sale itself runs 10–31 December.
    pageOf({
      id: 'pg_3',
      slug: 'winter-sale-2026',
      title: 'Winter sale 2026',
      type: 'LANDING',
      status: 'PUBLISHED',
      publishedAt: ago(2, 21, 20),
      updatedAt: ago(2, 21, 20),
      excerpt: 'Up to 25% off sheesham and teak, 10 to 31 December. Subscribers shop a day early.',
      heroMediaId: 'med_bn_winter_desktop',
      ogMediaId: 'med_bn_winter_desktop',
      seoTitle: 'Winter sale: up to 25% off solid wood furniture',
      seoDescription:
        'Sofas, beds and dining sets in sheesham and teak at up to 25% off, 10 to 31 December.',
      viewCount: 1_842,
      version: 6,
      blocks: [
        [
          'HERO_SLIDER',
          {
            slides: [
              {
                mediaId: 'med_bn_winter_desktop',
                mobileMediaId: 'med_bn_winter_mobile',
                altText: 'Teak sofa with wool throws by a window: winter sale, up to 25% off',
                headline: 'Winter sale: up to 25% off sheesham and teak',
                subheadline: '10 to 31 December. Built to order and installed free.',
                ctaLabel: 'Shop the winter edit',
                ctaUrl: '/collections/winter-sale',
              },
            ],
            autoplayMs: 6000,
            showDots: false,
          },
        ],
        [
          'COUNTDOWN_DEAL',
          {
            collectionId: 'col_2',
            headline: 'The sale ends 31 December',
            subheadline: 'Prices drop at midnight on 10 December.',
            endsAt: ahead(24, 13.5),
            limit: 12,
          },
        ],
        [
          'FEATURED_COLLECTION',
          {
            collectionId: 'col_2',
            title: 'Everything in the winter sale',
            limit: 12,
            showViewAll: true,
          },
        ],
        [
          'PRODUCT_GRID',
          {
            title: 'Last pieces, up to 40% off',
            productIds: [],
            collectionId: 'col_26',
            limit: 8,
            columns: 4,
          },
        ],
        [
          'RICH_TEXT',
          prose(
            '<h3>Sale terms</h3><ul><li>Prices valid 10 to 31 December 2026, or while stock lasts.</li><li>Floor models are sold as seen and carry the full warranty.</li><li>Cannot be combined with other offers or coupons.</li></ul>',
          ),
        ],
        [
          'NEWSLETTER_SIGNUP',
          {
            headline: 'Get early access',
            subheadline: 'Subscribers shop the sale a day early.',
            buttonLabel: 'Notify me',
          },
        ],
      ],
    }),
    pageOf({
      id: 'pg_14',
      slug: 'republic-day-sale-2027',
      title: 'Republic Day sale 2027',
      type: 'LANDING',
      status: 'SCHEDULED',
      publishedAt: ahead(48, 4),
      scheduledAt: ahead(48, 4),
      expiresAt: ahead(51, 18),
      updatedAt: ago(3, 4),
      version: 4,
      blocks: [
        [
          'BANNER_FULL',
          {
            mediaId: 'med_bn_republic',
            altText: 'A tricolour runner on a sheesham coffee table',
            headline: 'Republic Day sale: up to 26% off',
            ctaLabel: 'Set a reminder',
            ctaUrl: '/republic-day-sale-2027',
          },
        ],
        [
          'COUNTDOWN_DEAL',
          { collectionId: 'col_9', headline: 'Four days only', endsAt: ahead(51, 18), limit: 8 },
        ],
      ],
    }),
    pageOf({
      id: 'pg_15',
      slug: 'christmas-hosting',
      title: 'Christmas hosting',
      type: 'LANDING',
      status: 'SCHEDULED',
      publishedAt: ahead(4),
      scheduledAt: ahead(4),
      expiresAt: ahead(20),
      updatedAt: ago(1, 2),
      seoDescription:
        'Dining sets, chairs and serving pieces for Christmas at home, and gifts under ₹15,000.',
      version: 7,
      blocks: [
        [
          'BANNER_FULL',
          {
            mediaId: 'med_p26_front',
            altText: 'A sheesham six-seater dining table laid for Christmas dinner',
            headline: 'Host Christmas at home',
            subheadline: 'Dining sets delivered and installed before 24 December in metro cities.',
          },
        ],
        [
          'FEATURED_COLLECTION',
          { collectionId: 'col_24', title: 'Christmas hosting', limit: 8, showViewAll: true },
        ],
        [
          'PRODUCT_GRID',
          {
            title: 'Gifts under ₹15,000',
            productIds: ['prd_63', 'prd_32', 'prd_15', 'prd_9', 'prd_31', 'prd_57'],
            limit: 6,
            columns: 3,
          },
        ],
      ],
    }),
    // Scheduled and running now: SCHEDULED is all the list says about it.
    pageOf({
      id: 'pg_16',
      slug: 'wedding-season-furniture',
      title: 'Wedding season edit',
      type: 'LANDING',
      status: 'SCHEDULED',
      publishedAt: ago(24),
      scheduledAt: ago(24),
      expiresAt: ahead(60),
      updatedAt: ago(5, 3),
      heroMediaId: 'med_cat_bedroom_banner',
      seoTitle: 'Wedding season furniture for your first home',
      seoDescription:
        'Beds, wardrobes and dining sets for newlyweds, delivered before the big day.',
      viewCount: 31_877,
      version: 15,
      blocks: [
        [
          'HERO_SLIDER',
          {
            slides: [
              {
                mediaId: 'med_cat_bedroom_banner',
                altText: 'A carved sheesham king bed dressed in marigold and white linen',
                headline: 'Your first home, made to last',
                ctaLabel: 'Shop the edit',
                ctaUrl: '/collections/wedding-season-bedroom',
              },
              {
                mediaId: 'med_p10_lifestyle',
                headline: 'A dining table for every family dinner to come',
                ctaLabel: 'Shop dining',
                ctaUrl: '/dining',
              },
            ],
            autoplayMs: 6000,
            showDots: true,
          },
        ],
        [
          'FEATURED_COLLECTION',
          {
            collectionId: 'col_29',
            title: 'The wedding season bedroom',
            limit: 8,
            showViewAll: true,
          },
        ],
        [
          'PRODUCT_CAROUSEL',
          {
            title: 'Beds for the newlyweds',
            productIds: [],
            categoryId: 'cat_beds',
            limit: 12,
            showViewAll: true,
          },
        ],
        [
          'BANNER_SPLIT',
          {
            panels: [
              {
                mediaId: 'med_p8_open',
                headline: 'Wardrobes with room for two',
                ctaUrl: '/wardrobes',
              },
              {
                mediaId: 'med_p64_lifestyle',
                headline: 'Gift the couple a family table',
                ctaUrl: '/products/maharaja-hand-carved-sheesham-twelve-seater-dining-set',
              },
            ],
          },
        ],
        [
          'LEAD_FORM_CTA',
          {
            leadFormKey: 'home-interiors',
            headline: 'Furnishing a new home?',
            subheadline: 'Our designers plan every room to your budget, free of charge.',
            buttonLabel: 'Book a free consultation',
          },
        ],
      ],
    }),
    // Published once with an end date; past it, the list still says Published.
    pageOf({
      id: 'pg_17',
      slug: 'monsoon-sale-2026',
      title: 'Monsoon sale 2026',
      type: 'LANDING',
      status: 'PUBLISHED',
      publishedAt: ago(150),
      expiresAt: ago(130),
      updatedAt: ago(129),
      viewCount: 54_920,
      version: 9,
      blocks: [
        [
          'BANNER_FULL',
          {
            mediaId: 'med_p14_lifestyle',
            altText: 'A rosewood swing chair on a rain-soaked balcony',
            headline: 'Monsoon sale: swings and balcony furniture from ₹29,999',
          },
        ],
        [
          'PRODUCT_GRID',
          {
            title: 'For the balcony',
            productIds: [],
            categoryId: 'cat_outdoor',
            limit: 8,
            columns: 4,
          },
        ],
      ],
    }),
    pageOf({
      id: 'pg_18',
      slug: 'diwali-sale-2025',
      title: 'Diwali sale 2025',
      type: 'LANDING',
      status: 'ARCHIVED',
      publishedAt: ago(405),
      expiresAt: ago(380),
      updatedAt: ago(372),
      viewCount: 88_213,
      version: 18,
      blocks: [
        ['BANNER_FULL', { mediaId: 'med_p64_front', headline: 'Diwali sale: up to 35% off' }],
        [
          'PRODUCT_GRID',
          {
            title: 'Festive bestsellers',
            productIds: ['prd_1', 'prd_26', 'prd_64'],
            limit: 8,
            columns: 4,
          },
        ],
      ],
    }),
    pageOf({
      id: 'pg_19',
      slug: 'onam-specials-2026',
      title: 'Onam specials 2026',
      type: 'LANDING',
      status: 'ARCHIVED',
      publishedAt: ago(112),
      expiresAt: ago(88),
      updatedAt: ago(84),
      viewCount: 12_866,
      version: 6,
      blocks: [
        [
          'BANNER_FULL',
          {
            mediaId: 'med_p4_detail',
            headline: 'Onam specials: teak and rosewood for the festive home',
          },
        ],
        [
          'PRODUCT_CAROUSEL',
          {
            title: 'Teak and rosewood favourites',
            productIds: ['prd_8', 'prd_19', 'prd_33', 'prd_39', 'prd_43', 'prd_49'],
            limit: 12,
            showViewAll: false,
          },
        ],
      ],
    }),
    pageOf({
      id: 'pg_20',
      slug: 'now-open-hyderabad',
      title: 'Now open in Hyderabad',
      type: 'LANDING',
      status: 'PUBLISHED',
      publishedAt: ago(62),
      updatedAt: ago(30),
      seoDescription: 'Our Jubilee Hills experience centre is open daily, 10:30 am to 8:30 pm.',
      viewCount: 8_833,
      version: 7,
      blocks: [
        [
          'BANNER_FULL',
          {
            mediaId: 'med_p1_lifestyle',
            altText: 'A Kaveri sofa on the floor of the Jubilee Hills experience centre',
            headline: 'Now open in Jubilee Hills, Hyderabad',
            subheadline: '9,000 square feet of sofas, beds and dining sets to sit on.',
            ctaLabel: 'Get directions',
            ctaUrl: 'https://maps.google.com/?q=17.4316,78.4076',
          },
        ],
        ['STORE_LOCATOR', { title: 'Find us', storeIds: ['str_hyd_jubilee_hills'], showMap: true }],
        [
          'INSTAGRAM_GRID',
          {
            handle: '@clearwood.furnitures',
            title: 'Opening weekend',
            items: [
              { mediaId: 'med_p1_angle' },
              { mediaId: 'med_p2_lifestyle' },
              { mediaId: 'med_p10_lifestyle' },
              { mediaId: 'med_p22_front' },
            ],
          },
        ],
        [
          'LEAD_FORM_CTA',
          {
            leadFormKey: 'home-interiors',
            headline: 'Book a consultation in Jubilee Hills',
            buttonLabel: 'Book a visit',
          },
        ],
      ],
    }),
    pageOf({
      id: 'pg_21',
      slug: 'lp-solid-wood-sofas',
      title: 'Solid wood sofas — limited offer',
      type: 'LANDING',
      status: 'PUBLISHED',
      noIndex: true,
      template: 'ads-landing',
      publishedAt: ago(95),
      updatedAt: ago(7, 4),
      seoTitle: 'Solid wood sofas with free installation',
      viewCount: 26_371,
      version: 6,
      blocks: [
        [
          'HERO_SLIDER',
          {
            slides: [
              {
                mediaId: 'med_p1_lifestyle',
                altText: 'A Kaveri sheesham sofa in teal fabric',
                headline: 'Sheesham sofas from ₹44,999',
                subheadline: 'Built to order in your fabric. Free delivery and installation.',
                ctaLabel: 'Choose your sofa',
                ctaUrl: '/sofas',
              },
            ],
            autoplayMs: 0,
            showDots: false,
          },
        ],
        [
          'USP_STRIP',
          {
            items: [
              { title: 'Frames guaranteed for three years' },
              { title: '60+ fabrics', subtitle: 'Swatches posted free' },
              { title: 'Built in 4 weeks' },
            ],
          },
        ],
        [
          'PRODUCT_GRID',
          {
            title: 'Our sofas',
            productIds: ['prd_1', 'prd_2', 'prd_33', 'prd_49', 'prd_50'],
            limit: 8,
            columns: 3,
          },
        ],
        [
          'LEAD_FORM_CTA',
          {
            leadFormKey: 'product-enquiry',
            headline: 'Not sure which sofa fits?',
            subheadline: 'Send us your room size; we call back within the hour.',
            buttonLabel: 'Call me back',
          },
        ],
      ],
    }),
    pageOf({
      id: 'pg_36',
      slug: 'pongal-sankranti-offers-2027',
      title: 'Pongal and Sankranti offers 2027',
      type: 'LANDING',
      status: 'SCHEDULED',
      publishedAt: ahead(37),
      scheduledAt: ahead(37),
      expiresAt: ahead(42),
      updatedAt: ago(4, 6),
      version: 3,
      blocks: [
        [
          'BANNER_FULL',
          {
            mediaId: 'med_p10_lifestyle',
            altText: 'A mango wood dining table with a festive kolam beside it',
            headline: 'Pongal and Sankranti: bedside tables from ₹11,999',
          },
        ],
        [
          'FEATURED_COLLECTION',
          { collectionId: 'col_25', title: 'Pongal and Sankranti', limit: 8, showViewAll: true },
        ],
      ],
    }),
  ];
}

function categoryLandingPages(): CmsPage[] {
  return [
    pageOf({
      id: 'pg_22',
      slug: 'sofa-store',
      title: 'Sofas for every living room',
      type: 'CATEGORY_LANDING',
      status: 'PUBLISHED',
      publishedAt: ago(180),
      updatedAt: ago(19),
      heroMediaId: 'med_cat_living_banner',
      seoTitle: 'Solid wood sofas, built to order',
      seoDescription: 'Three-seaters, sectionals and accent chairs in sheesham, teak and acacia.',
      viewCount: 41_290,
      version: 13,
      blocks: [
        [
          'BANNER_FULL',
          {
            mediaId: 'med_cat_living_banner',
            mobileMediaId: 'med_cat_living_mobile',
            altText: 'Three ClearWood sofas in a row, in teal, mustard and grey',
            headline: 'Sofas built for Indian living rooms',
            subheadline: 'Deep seats, hard-wearing fabrics, frames that survive a house move.',
          },
        ],
        [
          'PRODUCT_GRID',
          { title: 'All sofas', productIds: [], categoryId: 'cat_sofas', limit: 24, columns: 4 },
        ],
        [
          'FAQ_ACCORDION',
          { title: 'Choosing a sofa', faqIds: ['faq_24', 'faq_11', 'faq_21'], limit: 3 },
        ],
        [
          'LEAD_FORM_CTA',
          {
            leadFormKey: 'custom-furniture',
            headline: 'Need a sofa in your size?',
            subheadline: 'Most frames can be made up to 20% longer or shorter. Tell us the space.',
            buttonLabel: 'Ask for a custom size',
          },
        ],
        [
          'TESTIMONIALS',
          {
            title: 'A sofa that lived up to the showroom',
            testimonialIds: ['tst_1'],
            featuredOnly: false,
            limit: 1,
          },
        ],
      ],
    }),
    pageOf({
      id: 'pg_23',
      slug: 'dining-sets',
      title: 'Dining sets for every family',
      type: 'CATEGORY_LANDING',
      status: 'PUBLISHED',
      publishedAt: ago(170),
      updatedAt: ago(23),
      seoDescription: 'Four-, six- and twelve-seater dining sets in solid sheesham and teak.',
      viewCount: 28_455,
      version: 10,
      blocks: [
        [
          'BANNER_SPLIT',
          {
            panels: [
              {
                mediaId: 'med_cat_dining_banner',
                headline: 'Six-seaters from ₹82,999',
                ctaUrl: '/dining-tables',
              },
              {
                mediaId: 'med_p64_lifestyle',
                headline: 'The hand-carved Maharaja set',
                ctaUrl: '/products/maharaja-hand-carved-sheesham-twelve-seater-dining-set',
              },
            ],
          },
        ],
        [
          'PRODUCT_GRID',
          {
            title: 'Dining tables',
            productIds: [],
            categoryId: 'cat_dining_tables',
            limit: 12,
            columns: 4,
          },
        ],
        [
          'PRODUCT_CAROUSEL',
          {
            title: 'Chairs to match',
            productIds: [],
            categoryId: 'cat_dining_chairs',
            limit: 12,
            showViewAll: true,
          },
        ],
        [
          'RICH_TEXT',
          prose(
            '<h2>How big a table do you need?</h2><p>Allow 60 cm of table edge per person and 90 cm between the table and the wall so that chairs can be pulled out. A six-seater needs a room at least 3.3 m by 2.7 m.</p>',
          ),
        ],
      ],
    }),
    // Unpublished back to draft after a photo shoot fell through: the banner has no image yet.
    pageOf({
      id: 'pg_24',
      slug: 'bedroom-collection',
      title: 'Bedroom furniture',
      type: 'CATEGORY_LANDING',
      status: 'DRAFT',
      publishedAt: ago(75),
      updatedAt: ago(8, 1),
      viewCount: 3_301,
      version: 9,
      blocks: [
        [
          'BANNER_FULL',
          {
            mediaId: '',
            headline: 'Bedrooms built around you',
            subheadline: 'Beds, wardrobes and bedside tables made to your measurements.',
          },
        ],
        [
          'PRODUCT_GRID',
          { title: 'Beds', productIds: [], categoryId: 'cat_beds', limit: 12, columns: 4 },
        ],
      ],
    }),
    pageOf({
      id: 'pg_25',
      slug: 'work-from-home',
      title: 'Work from home: desks and bookshelves',
      type: 'CATEGORY_LANDING',
      status: 'PUBLISHED',
      publishedAt: ago(230),
      updatedAt: ago(41),
      seoDescription: 'Study desks and bookshelves in solid wood for the home office.',
      viewCount: 15_620,
      version: 6,
      blocks: [
        [
          'USP_STRIP',
          {
            items: [
              { title: 'Cable cut-outs on every desk' },
              { title: 'Shelves rated for 25 kg each' },
              { title: 'Made to your alcove' },
            ],
          },
        ],
        [
          'FEATURED_COLLECTION',
          { collectionId: 'col_6', title: 'Work-from-home corners', limit: 5, showViewAll: true },
        ],
        [
          'PRODUCT_GRID',
          { title: 'Study desks', productIds: [], categoryId: 'cat_desks', limit: 8, columns: 4 },
        ],
        [
          'PRODUCT_CAROUSEL',
          {
            title: 'Bookshelves',
            productIds: [],
            categoryId: 'cat_bookshelves',
            limit: 12,
            showViewAll: true,
          },
        ],
      ],
    }),
    pageOf({
      id: 'pg_26',
      slug: 'kids-room',
      title: 'Kids’ room furniture',
      type: 'CATEGORY_LANDING',
      status: 'DRAFT',
      updatedAt: ago(14),
      version: 2,
      blocks: [
        [
          'RICH_TEXT',
          prose(
            '<h2>Kids’ rooms, coming in 2027</h2><p>Bunk beds, study desks and toy storage with rounded corners and non-toxic finishes.</p>',
          ),
        ],
        ['SPACER', { heightPx: 64, showDivider: false }],
      ],
    }),
  ];
}

function helpAndOtherPages(): CmsPage[] {
  return [
    pageOf({
      id: 'pg_27',
      slug: 'how-to-measure-your-space',
      title: 'How to measure your space before ordering',
      type: 'HELP',
      status: 'PUBLISHED',
      publishedAt: ago(300),
      updatedAt: ago(64),
      viewCount: 11_207,
      version: 3,
      blocks: [
        [
          'RICH_TEXT',
          prose(
            '<h2>Measure twice, order once</h2><ol><li>Measure the floor space and mark it with masking tape.</li><li>Measure every doorway, lift car and staircase turn on the way in.</li><li>Allow 75 cm to walk around beds and 90 cm behind dining chairs.</li></ol>',
          ),
        ],
        [
          'IMAGE_WITH_TEXT',
          {
            mediaId: 'med_p17_front',
            imagePosition: 'RIGHT',
            headline: 'The doorway is usually the problem',
            body: 'A three-seater sofa needs a doorway at least 80 cm wide. Most of our sofas have removable legs and arms; tell us at checkout if your entrance is tight.',
          },
        ],
        [
          'VIDEO_EMBED',
          {
            url: 'https://www.youtube-nocookie.com/embed/Lm4Qe8Ti2Ws',
            caption: 'Measuring a room in five minutes',
            autoplay: false,
          },
        ],
      ],
    }),
    pageOf({
      id: 'pg_28',
      slug: 'wardrobe-assembly-guide',
      title: 'Wardrobe assembly guide',
      type: 'HELP',
      status: 'PUBLISHED',
      publishedAt: ago(290),
      updatedAt: ago(71),
      viewCount: 6_544,
      version: 2,
      blocks: [
        [
          'RICH_TEXT',
          prose(
            '<h2>Assembling a three-door wardrobe</h2><p>Our fitters assemble every wardrobe for you. If you are moving house, keep this guide: dismantle in reverse order and never lift a wardrobe with its doors on.</p>',
          ),
        ],
        [
          'VIDEO_EMBED',
          {
            url: 'https://player.vimeo.com/video/824611937',
            posterMediaId: 'med_p8_open',
            caption: 'Dismantling an Aranya wardrobe for a house move',
            autoplay: false,
          },
        ],
      ],
    }),
    pageOf({
      id: 'pg_29',
      slug: 'teak-vs-sheesham',
      title: 'Teak or sheesham: which wood is right for you',
      type: 'HELP',
      status: 'DRAFT',
      updatedAt: ago(2, 1),
      version: 5,
      blocks: [
        [
          'RICH_TEXT',
          prose(
            '<h2>Teak or sheesham?</h2><p>Teak is golden, oily and shrugs off humidity, which makes it the choice for coastal cities. Sheesham is darker, harder and takes carving beautifully.</p>',
          ),
        ],
        [
          'IMAGE_WITH_TEXT',
          {
            mediaId: '',
            imagePosition: 'LEFT',
            headline: 'Side by side',
            body: 'Photographs of both woods in natural and walnut finishes are still to come.',
          },
        ],
      ],
    }),
    pageOf({
      id: 'pg_30',
      slug: 'careers',
      title: 'Careers at ClearWood',
      type: 'STANDARD',
      status: 'PUBLISHED',
      publishedAt: ago(330),
      updatedAt: ago(47),
      viewCount: 2_410,
      version: 4,
      blocks: [
        [
          'RICH_TEXT',
          prose(
            '<h2>Work with us</h2><p>We are hiring carpenters and polishers in Peenya, design consultants for our experience centres and a delivery lead for Hyderabad. Write to careers@clearwood.in with your experience.</p>',
          ),
        ],
        [
          'IMAGE_WITH_TEXT',
          {
            mediaId: 'med_workshop',
            imagePosition: 'LEFT',
            headline: 'Apprenticeships in Jodhpur',
            body: 'Every year we take on twelve apprentice carvers, paid from the first day and trained by our master carvers for two years.',
          },
        ],
      ],
    }),
    pageOf({
      id: 'pg_31',
      slug: 'trade-programme',
      title: 'Trade programme for architects and designers',
      type: 'STANDARD',
      status: 'PUBLISHED',
      publishedAt: ago(240),
      updatedAt: ago(36),
      seoDescription:
        'Trade pricing, samples and a dedicated projects manager for architects and designers.',
      viewCount: 3_972,
      version: 5,
      blocks: [
        [
          'RICH_TEXT',
          prose(
            '<h2>For architects and interior designers</h2><ul><li>Trade pricing on every order.</li><li>Wood and fabric samples posted free.</li><li>Custom sizes and finishes drawn by our workshop.</li></ul>',
          ),
        ],
        [
          'LEAD_FORM_CTA',
          {
            leadFormKey: 'contract-work',
            headline: 'Working on a project? Tell us about it',
            buttonLabel: 'Apply now',
          },
        ],
        [
          'TESTIMONIALS',
          {
            title: 'Designers who work with us',
            testimonialIds: ['tst_5'],
            featuredOnly: false,
            limit: 1,
          },
        ],
      ],
    }),
    pageOf({
      id: 'pg_32',
      slug: 'payment-options',
      title: 'No-cost EMI and payment options',
      type: 'STANDARD',
      status: 'PUBLISHED',
      publishedAt: ago(310),
      updatedAt: ago(11),
      seoDescription: 'Pay by UPI, card, netbanking or no-cost EMI up to 12 months.',
      viewCount: 13_586,
      version: 8,
      blocks: [
        [
          'RICH_TEXT',
          prose(
            '<h2>Ways to pay</h2><p>UPI, all major credit and debit cards, netbanking from 50+ banks, and no-cost EMI on orders above ₹25,000. Orders above ₹2,00,000 can also be paid by bank transfer.</p>',
          ),
        ],
        [
          'TRUST_BADGES',
          {
            items: [
              { label: 'UPI', caption: 'Google Pay, PhonePe, Paytm, BHIM' },
              { label: 'Cards', caption: 'Visa, Mastercard, RuPay, Amex' },
              { label: 'No-cost EMI', caption: '3 to 12 months' },
            ],
          },
        ],
        [
          'FAQ_ACCORDION',
          { title: 'Payment questions', faqIds: [], visibility: 'PAYMENT', limit: 6 },
        ],
      ],
    }),
    pageOf({
      id: 'pg_33',
      slug: 'delivery-north-east',
      title: 'Delivery to the North-East',
      type: 'STANDARD',
      status: 'DRAFT',
      updatedAt: ago(6),
      version: 3,
      blocks: [
        [
          'RICH_TEXT',
          prose(
            '<h2>Delivering to Guwahati, Shillong and beyond</h2><p>From January we deliver to every pincode in Assam, Meghalaya and Tripura in 12 to 18 days, with installation in Guwahati.</p>',
          ),
        ],
      ],
    }),
    pageOf({
      id: 'pg_34',
      slug: 'enquiry-thank-you',
      title: 'Thank you for your enquiry',
      type: 'STANDARD',
      status: 'PUBLISHED',
      noIndex: true,
      publishedAt: ago(320),
      updatedAt: ago(120),
      viewCount: 19_804,
      version: 2,
      blocks: [
        [
          'RICH_TEXT',
          prose(
            '<h2>Thank you, we will call you shortly</h2><p>A design consultant will call you within one working day.</p>',
          ),
        ],
        [
          'PRODUCT_CAROUSEL',
          {
            title: 'While you wait',
            productIds: ['prd_1', 'prd_7', 'prd_26', 'prd_19'],
            limit: 12,
            showViewAll: false,
          },
        ],
      ],
    }),
    pageOf({
      id: 'pg_35',
      slug: 'become-a-partner',
      title: 'Become a partner',
      type: 'STANDARD',
      status: 'DRAFT',
      updatedAt: ago(18),
      version: 2,
      blocks: [
        [
          'RICH_TEXT',
          prose(
            '<h2>Open a ClearWood studio in your city</h2><p>We are looking for partners in Coimbatore, Nagpur and Visakhapatnam.</p>',
          ),
        ],
        [
          'LEAD_FORM_CTA',
          {
            leadFormKey: 'become-a-partner',
            headline: 'Tell us about yourself',
            buttonLabel: 'Enquire now',
          },
        ],
      ],
    }),
  ];
}

/* ---------------------------------------------------------------------------------- revisions */

type RevisionSpec = [days: number, hours: number, editorId: string | null, note: string];

/** Saved versions, oldest first; the API writes one on every publish and around a restore. */
function revisions(pageId: string, specs: readonly RevisionSpec[]): PageRevision[] {
  const key = pageId.replace(/^pg_/, '');
  return specs.map(([days, hours, editorId, note], index) => ({
    id: `rev_${key}_${index + 1}`,
    version: index + 1,
    editedById: editorId,
    editedByName: editorId ? adminName(editorId) : null,
    note,
    createdAt: ago(days, hours),
  }));
}

function buildRevisions(): Record<string, PageRevision[]> {
  const launch: RevisionSpec = [418, 2, null, 'published'];
  return {
    pg_1: revisions('pg_1', [
      launch,
      [300, 4, 'adm_5', 'published'],
      [190, 6, 'adm_5', 'published'],
      [62, 3, 'adm_1', 'published'],
      [45, 1, 'adm_5', 'published'],
      [27, 4, 'adm_2', 'before restoring v4'],
      [27, 4, 'adm_2', 'restored v4'],
      [6, 3, 'adm_5', 'published'],
    ]),
    pg_3: revisions('pg_3', [[2, 21, 'adm_5', 'published']]),
    pg_4: revisions('pg_4', [launch, [16, 5, 'adm_5', 'published']]),
    pg_5: revisions('pg_5', [launch, [33, 1, 'adm_5', 'published']]),
    pg_6: revisions('pg_6', [
      [150, 2, 'adm_5', 'published'],
      [62, 0, 'adm_5', 'published'],
      [9, 2, 'adm_2', 'published'],
    ]),
    pg_7: revisions('pg_7', [launch, [4, 1, 'adm_4', 'published']]),
    pg_8: revisions('pg_8', [[260, 5, 'adm_5', 'published']]),
    pg_10: revisions('pg_10', [
      [205, 3, 'adm_5', 'published'],
      [2, 6, 'adm_2', 'published'],
    ]),
    pg_2: revisions('pg_2', [launch]),
    pg_11: revisions('pg_11', [launch, [97, 0, 'adm_1', 'published']]),
    pg_12: revisions('pg_12', [launch]),
    pg_13: revisions('pg_13', [launch, [58, 2, 'adm_4', 'published']]),
    pg_22: revisions('pg_22', [[180, 4, 'adm_3', 'published']]),
    pg_23: revisions('pg_23', [[170, 2, 'adm_3', 'published']]),
    pg_24: revisions('pg_24', [[75, 6, 'adm_3', 'published']]),
    pg_25: revisions('pg_25', [[230, 1, 'adm_3', 'published']]),
    pg_27: revisions('pg_27', [[300, 0, 'adm_5', 'published']]),
    pg_28: revisions('pg_28', [[290, 3, 'adm_5', 'published']]),
    pg_17: revisions('pg_17', [[160, 5, 'adm_5', 'published']]),
    pg_18: revisions('pg_18', [[405, 7, 'adm_5', 'published']]),
    pg_19: revisions('pg_19', [[112, 2, 'adm_5', 'published']]),
    pg_20: revisions('pg_20', [[62, 4, 'adm_2', 'published']]),
    pg_30: revisions('pg_30', [[330, 1, 'adm_1', 'published']]),
    pg_31: revisions('pg_31', [[240, 6, 'adm_5', 'published']]),
    pg_32: revisions('pg_32', [
      [310, 2, 'adm_5', 'published'],
      [11, 0, 'adm_4', 'published'],
    ]),
    pg_34: revisions('pg_34', [[320, 1, 'adm_5', 'published']]),
    pg_21: revisions('pg_21', [[95, 3, 'adm_2', 'published']]),
  };
}

/* ------------------------------------------------------------------------------------ banners */

type BannerSpec = Pick<BannerRow, 'id' | 'name' | 'position' | 'updatedAt'> &
  Partial<Omit<BannerRow, 'placement' | 'deviceVisibility'>> & {
    placement: BannerPlacement;
    deviceVisibility?: DeviceVisibility;
    createdAt: string;
  };

function bannerOf(spec: BannerSpec): BannerRecord {
  return {
    mediaId: null,
    mobileMediaId: null,
    altText: null,
    headline: null,
    subheadline: null,
    ctaLabel: null,
    ctaUrl: null,
    ctaStyle: null,
    backgroundHex: null,
    textHex: null,
    isActive: true,
    deviceVisibility: 'ALL',
    startsAt: null,
    endsAt: null,
    targetCategoryIdsJson: null,
    targetCollectionIdsJson: null,
    impressionCount: 0,
    clickCount: 0,
    version: 1,
    ...spec,
  };
}

function buildBanners(): BannerRecord[] {
  return [
    // Switched off by the banner-schedule job when it reached its end date (see the audit log).
    bannerOf({
      id: 'bnr_1',
      name: 'Diwali sale 2026 — home hero',
      placement: 'HOME_HERO',
      mediaId: 'med_bn_diwali_desktop',
      mobileMediaId: 'med_bn_diwali_mobile',
      altText: 'A living room lit with diyas: up to 30% off sheesham furniture',
      headline: 'Diwali sale: up to 30% off sheesham furniture',
      subheadline: 'Light up your home with solid wood.',
      ctaLabel: 'Shop the sale',
      ctaUrl: '/diwali-sale-2026',
      ctaStyle: 'PRIMARY',
      textHex: '#FFF7E6',
      isActive: false,
      position: 0,
      startsAt: ago(36, 1),
      endsAt: ago(20, 10, 30),
      targetCollectionIdsJson: idList(['col_4']),
      impressionCount: 412_380,
      clickCount: 19_855,
      version: 6,
      createdAt: ago(37, 2),
      updatedAt: ago(20, 10, 30),
    }),
    bannerOf({
      id: 'bnr_2',
      name: 'Winter sale 2026 — home hero',
      placement: 'HOME_HERO',
      mediaId: 'med_bn_winter_desktop',
      mobileMediaId: 'med_bn_winter_mobile',
      altText: 'Teak sofa with wool throws by a window: winter sale, up to 25% off',
      headline: 'Winter sale: up to 25% off sheesham and teak',
      subheadline:
        'Sofas, beds and dining sets, built to order and installed free. 10 to 31 December.',
      ctaLabel: 'Shop the sale',
      ctaUrl: '/winter-sale-2026',
      ctaStyle: 'PRIMARY',
      textHex: '#FFFFFF',
      position: 0,
      startsAt: ahead(2, 13.5),
      endsAt: ahead(24, 13.5),
      targetCollectionIdsJson: idList(['col_2']),
      createdAt: ago(2, 21, 40),
      updatedAt: ago(2, 21, 40),
    }),
    bannerOf({
      id: 'bnr_3',
      name: 'Wedding season — home hero',
      placement: 'HOME_HERO',
      mediaId: 'med_cat_bedroom_banner',
      altText: 'A carved sheesham king bed dressed in marigold and white linen',
      headline: 'Furnish your first home together',
      subheadline: 'Wedding-season picks for the bedroom and dining room.',
      ctaLabel: 'See the wedding edit',
      ctaUrl: '/wedding-season-furniture',
      ctaStyle: 'SECONDARY',
      position: 1,
      targetCollectionIdsJson: idList(['col_29']),
      impressionCount: 96_400,
      clickCount: 2_310,
      version: 3,
      createdAt: ago(24),
      updatedAt: ago(12, 5),
    }),
    bannerOf({
      id: 'bnr_4',
      name: 'Republic Day sale 2027 — home hero',
      placement: 'HOME_HERO',
      mediaId: 'med_bn_republic',
      headline: 'Republic Day sale: up to 26% off',
      isActive: false,
      position: 2,
      startsAt: ahead(48, 4),
      endsAt: ahead(51, 18),
      createdAt: ago(0, 2),
      updatedAt: ago(0, 1, 50),
    }),
    bannerOf({
      id: 'bnr_5',
      name: 'Our workshop — home hero',
      placement: 'HOME_HERO',
      mediaId: 'med_workshop',
      altText: 'Artisans hand-carving sheesham panels in the Jodhpur workshop',
      headline: 'Made in our own workshops since 2009',
      ctaLabel: 'Our story',
      ctaUrl: '/about-us',
      ctaStyle: 'LINK',
      deviceVisibility: 'DESKTOP_ONLY',
      position: 3,
      impressionCount: 141_772,
      clickCount: 1_960,
      version: 2,
      createdAt: ago(240),
      updatedAt: ago(62),
    }),
    bannerOf({
      id: 'bnr_6',
      name: 'Free installation — home strip',
      placement: 'HOME_STRIP',
      headline: 'Free installation on every bed, wardrobe and dining set',
      subheadline: 'Our team does not leave until it stands level.',
      backgroundHex: '#F5EFE6',
      textHex: '#3F2A1E',
      position: 0,
      impressionCount: 152_004,
      clickCount: 1_204,
      version: 2,
      createdAt: ago(210),
      updatedAt: ago(64),
    }),
    bannerOf({
      id: 'bnr_7',
      name: 'No-cost EMI — home strip',
      placement: 'HOME_STRIP',
      headline: 'No-cost EMI up to 12 months on orders above ₹25,000',
      ctaLabel: 'See eligible cards',
      ctaUrl: '/payment-options',
      ctaStyle: 'LINK',
      backgroundHex: '#1F2937',
      textHex: '#FFFFFF',
      deviceVisibility: 'DESKTOP_ONLY',
      position: 1,
      impressionCount: 88_115,
      clickCount: 2_904,
      version: 3,
      createdAt: ago(140),
      updatedAt: ago(11),
    }),
    bannerOf({
      id: 'bnr_8',
      name: 'Free delivery in Bengaluru — home strip',
      placement: 'HOME_STRIP',
      headline: 'Free delivery across Bengaluru on orders above ₹30,000',
      ctaLabel: 'Delivery details',
      ctaUrl: '/delivery-and-installation',
      ctaStyle: 'LINK',
      backgroundHex: '#EEF1E8',
      textHex: '#2F3B2B',
      position: 2,
      impressionCount: 61_502,
      clickCount: 1_877,
      createdAt: ago(98),
      updatedAt: ago(4, 1),
    }),
    // Left switched on after its window closed: the list says On, the dates say otherwise.
    bannerOf({
      id: 'bnr_9',
      name: 'Sofa exchange offer — home strip',
      placement: 'HOME_STRIP',
      headline: 'Exchange your old sofa and save up to ₹10,000',
      ctaLabel: 'How it works',
      ctaUrl: '/sofa-store',
      ctaStyle: 'LINK',
      position: 3,
      startsAt: ago(80),
      endsAt: ago(50),
      impressionCount: 74_310,
      clickCount: 3_066,
      version: 2,
      createdAt: ago(84),
      updatedAt: ago(79),
    }),
    bannerOf({
      id: 'bnr_10',
      name: 'Sofas — category top',
      placement: 'CATEGORY_TOP',
      mediaId: 'med_cat_living_banner',
      mobileMediaId: 'med_cat_living_mobile',
      altText: 'A sheesham sofa and a teak coffee table in a bright living room',
      headline: 'Sofas built for Indian living rooms',
      subheadline: 'Deep seats, hard-wearing fabrics, frames that survive a house move.',
      position: 0,
      targetCategoryIdsJson: idList(['cat_sofas']),
      impressionCount: 47_220,
      clickCount: 612,
      createdAt: ago(180),
      updatedAt: ago(19),
    }),
    bannerOf({
      id: 'bnr_11',
      name: 'Dining — category top',
      placement: 'CATEGORY_TOP',
      mediaId: 'med_cat_dining_banner',
      altText: 'A six-seater sheesham dining table laid for dinner',
      headline: 'Seat the whole family',
      subheadline: 'Six-, eight- and twelve-seaters in sheesham and teak.',
      position: 1,
      targetCategoryIdsJson: idList(['cat_dining_tables', 'cat_dining_chairs']),
      impressionCount: 31_904,
      clickCount: 455,
      createdAt: ago(170),
      updatedAt: ago(23),
    }),
    bannerOf({
      id: 'bnr_12',
      name: 'Beds — category top',
      placement: 'CATEGORY_TOP',
      mediaId: 'med_cat_bedroom_banner',
      altText: 'A king bed with its hydraulic storage open',
      headline: 'Hydraulic storage beds, made to last',
      position: 2,
      targetCategoryIdsJson: idList(['cat_beds']),
      impressionCount: 39_481,
      clickCount: 701,
      createdAt: ago(160),
      updatedAt: ago(40),
    }),
    bannerOf({
      id: 'bnr_13',
      name: 'Wardrobes — category top',
      placement: 'CATEGORY_TOP',
      mediaId: 'med_p8_open',
      altText: 'A three-door teak wardrobe with its doors open',
      headline: 'Wardrobes that close square, monsoon after monsoon',
      deviceVisibility: 'DESKTOP_ONLY',
      position: 3,
      targetCategoryIdsJson: idList(['cat_wardrobes']),
      impressionCount: 18_772,
      clickCount: 240,
      createdAt: ago(150),
      updatedAt: ago(52),
    }),
    bannerOf({
      id: 'bnr_14',
      name: 'Study — category top',
      placement: 'CATEGORY_TOP',
      mediaId: 'med_p12_front',
      altText: 'An acacia study desk by a window',
      headline: 'Work from home, properly',
      position: 4,
      targetCategoryIdsJson: idList(['cat_desks', 'cat_bookshelves']),
      targetCollectionIdsJson: idList(['col_6']),
      impressionCount: 22_016,
      clickCount: 318,
      createdAt: ago(230),
      updatedAt: ago(41),
    }),
    bannerOf({
      id: 'bnr_15',
      name: 'Swing chairs — monsoon offer',
      placement: 'CATEGORY_TOP',
      mediaId: 'med_p14_lifestyle',
      headline: 'Swing chairs from ₹29,999 this monsoon',
      isActive: false,
      position: 5,
      startsAt: ago(150),
      endsAt: ago(130),
      targetCategoryIdsJson: idList(['cat_swings']),
      impressionCount: 9_840,
      clickCount: 266,
      createdAt: ago(152),
      updatedAt: ago(129),
    }),
    bannerOf({
      id: 'bnr_16',
      name: 'Free assembly — product page',
      placement: 'PDP_SIDEBAR',
      headline: 'Free assembly included',
      subheadline: 'Beds, wardrobes and dining tables are installed by our own team.',
      position: 0,
      targetCategoryIdsJson: idList(['cat_beds', 'cat_wardrobes', 'cat_dining_tables']),
      impressionCount: 126_330,
      clickCount: 0,
      createdAt: ago(200),
      updatedAt: ago(90),
    }),
    bannerOf({
      id: 'bnr_17',
      name: 'Fabric swatches by post — product page',
      placement: 'PDP_SIDEBAR',
      mediaId: 'med_sw_indigo',
      altText: 'Indigo cotton upholstery',
      headline: 'Not sure about the fabric?',
      subheadline: 'We post up to five swatches free, anywhere in India.',
      ctaLabel: 'Request swatches',
      ctaUrl: 'mailto:swatches@clearwood.in',
      ctaStyle: 'SECONDARY',
      position: 1,
      targetCategoryIdsJson: idList(['cat_sofas', 'cat_accent']),
      impressionCount: 58_204,
      clickCount: 1_402,
      createdAt: ago(120),
      updatedAt: ago(35),
    }),
    bannerOf({
      id: 'bnr_18',
      name: 'Talk to a design consultant — product page',
      placement: 'PDP_SIDEBAR',
      headline: 'Talk to a design consultant',
      ctaLabel: 'Call +91 80 4718 2200',
      ctaUrl: 'tel:+918047182200',
      ctaStyle: 'LINK',
      deviceVisibility: 'MOBILE_ONLY',
      position: 2,
      impressionCount: 34_990,
      clickCount: 1_215,
      createdAt: ago(90),
      updatedAt: ago(14),
    }),
    bannerOf({
      id: 'bnr_19',
      name: 'GST invoice — cart',
      placement: 'CART_PROMO',
      headline: 'GST invoice on every order',
      subheadline: 'Add your GSTIN at checkout to claim input tax credit.',
      position: 0,
      impressionCount: 70_441,
      clickCount: 0,
      createdAt: ago(300),
      updatedAt: ago(300),
    }),
    bannerOf({
      id: 'bnr_20',
      name: 'Add a care kit — cart',
      placement: 'CART_PROMO',
      headline: 'Add the Wood Polish and Care Kit for ₹99',
      ctaLabel: 'Add to cart',
      ctaUrl: '/products/wood-polish-and-care-kit-200-ml',
      ctaStyle: 'SECONDARY',
      position: 1,
      impressionCount: 64_087,
      clickCount: 3_870,
      version: 2,
      createdAt: ago(76),
      updatedAt: ago(20),
    }),
    bannerOf({
      id: 'bnr_21',
      name: 'Free delivery above ₹30,000 — cart',
      placement: 'CART_PROMO',
      headline: 'Add ₹5,000 more for free delivery in Bengaluru',
      isActive: false,
      position: 2,
      impressionCount: 12_310,
      clickCount: 0,
      createdAt: ago(130),
      updatedAt: ago(70),
    }),
    bannerOf({
      id: 'bnr_22',
      name: 'Secure payments — checkout',
      placement: 'CHECKOUT',
      headline: 'Pay securely with UPI, cards or netbanking',
      position: 0,
      impressionCount: 41_208,
      clickCount: 0,
      createdAt: ago(310),
      updatedAt: ago(310),
    }),
    bannerOf({
      id: 'bnr_23',
      name: 'No-cost EMI — checkout',
      placement: 'CHECKOUT',
      headline: 'No-cost EMI on HDFC, ICICI, SBI, Axis and Kotak cards',
      position: 1,
      impressionCount: 38_115,
      clickCount: 2_009,
      createdAt: ago(140),
      updatedAt: ago(11),
    }),
    bannerOf({
      id: 'bnr_24',
      name: 'Announcement bar (old banner)',
      placement: 'ANNOUNCEMENT_BAR',
      headline: 'Free shipping on orders above ₹30,000',
      isActive: false,
      position: 0,
      impressionCount: 201_450,
      clickCount: 0,
      createdAt: ago(400),
      updatedAt: ago(200),
    }),
    bannerOf({
      id: 'bnr_25',
      name: 'Newsletter pop-up',
      placement: 'POPUP',
      mediaId: 'med_p1_lifestyle',
      altText: 'A Kaveri sheesham sofa with teal cushions',
      headline: 'Get ₹1,000 off your first order',
      subheadline: 'Join our list for new pieces and private sales.',
      ctaLabel: 'Sign me up',
      ctaUrl: '/newsletter',
      ctaStyle: 'PRIMARY',
      deviceVisibility: 'DESKTOP_ONLY',
      position: 0,
      impressionCount: 93_550,
      clickCount: 4_711,
      version: 3,
      createdAt: ago(60),
      updatedAt: ago(8),
    }),
    bannerOf({
      id: 'bnr_26',
      name: 'Exit pop-up: book a design consultation',
      placement: 'POPUP',
      headline: 'Before you go: sit on it at a showroom near you',
      ctaLabel: 'Book a consultation',
      ctaUrl: '/experience-centres',
      isActive: false,
      position: 1,
      impressionCount: 15_008,
      clickCount: 390,
      createdAt: ago(110),
      updatedAt: ago(80),
    }),
    bannerOf({
      id: 'bnr_27',
      name: 'App download pop-up',
      placement: 'POPUP',
      headline: 'Track your delivery in the ClearWood app',
      ctaLabel: 'Get the app',
      ctaUrl: 'https://play.google.com/store/apps/details?id=in.clearwood.app',
      deviceVisibility: 'MOBILE_ONLY',
      position: 2,
      startsAt: ahead(20),
      createdAt: ago(2),
      updatedAt: ago(2),
    }),
    bannerOf({
      id: 'bnr_28',
      name: 'Footer: visit our experience centres',
      placement: 'FOOTER',
      mediaId: 'med_store_indiranagar',
      altText: 'The ClearWood showroom on 100 Feet Road, Indiranagar, Bengaluru',
      headline: 'Sit on it before you buy it',
      subheadline: 'Eight experience centres in six cities.',
      ctaLabel: 'Find a centre',
      ctaUrl: '/experience-centres',
      ctaStyle: 'LINK',
      position: 0,
      impressionCount: 112_904,
      clickCount: 980,
      createdAt: ago(150),
      updatedAt: ago(9),
    }),
    bannerOf({
      id: 'bnr_29',
      name: 'Footer: trade programme',
      placement: 'FOOTER',
      headline: 'Architects and designers: join our trade programme',
      ctaLabel: 'Learn more',
      ctaUrl: '/trade-programme',
      ctaStyle: 'LINK',
      position: 1,
      impressionCount: 109_377,
      clickCount: 233,
      createdAt: ago(240),
      updatedAt: ago(36),
    }),
    bannerOf({
      id: 'bnr_30',
      name: 'Christmas hosting — home strip',
      placement: 'HOME_STRIP',
      mediaId: 'med_p26_front',
      altText: 'A sheesham six-seater dining table laid for Christmas dinner',
      headline: 'Host Christmas at home: dining sets delivered before 24 December',
      ctaLabel: 'Shop Christmas hosting',
      ctaUrl: '/christmas-hosting',
      ctaStyle: 'SECONDARY',
      position: 0,
      startsAt: ahead(4),
      endsAt: ahead(20),
      targetCollectionIdsJson: idList(['col_24']),
      createdAt: ago(1, 3),
      updatedAt: ago(1, 2),
    }),
  ];
}

/** `GET …/banners/{id}/stats`: the daily rollup, newest first, up to 60 rows (30 days). */
function bannerStats(banner: BannerRecord): BannerStats {
  const daily: BannerStats['daily'] = [];
  if (banner.impressionCount > 0) {
    const daysAgo = (iso: string) => Math.floor((NOW.getTime() - Date.parse(iso)) / 86_400_000);
    const newest = banner.endsAt && isPast(banner.endsAt) ? daysAgo(banner.endsAt) : 0;
    const oldest = Math.min(newest + 29, banner.startsAt ? daysAgo(banner.startsAt) : newest + 29);
    const perDay = banner.impressionCount / (oldest - newest + 21);
    const rate = banner.clickCount / banner.impressionCount;
    for (let day = newest; day <= oldest; day += 1) {
      const views = Math.round(perDay * (0.8 + ((day * 37 + banner.name.length) % 41) / 100));
      const dayKey = ago(day).slice(0, 10);
      daily.push({ entityType: 'BANNER_IMPRESSION', dayKey, viewCount: views });
      daily.push({
        entityType: 'BANNER_CLICK',
        dayKey,
        viewCount: Math.round(views * rate * (0.85 + ((day * 13) % 31) / 100)),
      });
    }
  }
  return {
    id: banner.id,
    name: banner.name,
    impressionCount: banner.impressionCount,
    clickCount: banner.clickCount,
    clickThroughBp:
      banner.impressionCount === 0
        ? 0
        : Math.round((banner.clickCount / banner.impressionCount) * 10_000),
    daily,
  };
}

/* ------------------------------------------------------------------------------ announcements */

function buildAnnouncements(): AnnouncementRow[] {
  const bar = (
    fields: Pick<AnnouncementRow, 'id' | 'message' | 'position' | 'createdAt'> &
      Partial<AnnouncementRow>,
  ): AnnouncementRow => ({
    linkUrl: null,
    linkLabel: null,
    backgroundHex: '#3F2A1E',
    textHex: '#FFFFFF',
    isDismissible: true,
    startsAt: null,
    endsAt: null,
    isActive: true,
    deviceVisibility: 'ALL',
    version: 1,
    ...fields,
  });
  return [
    bar({
      id: 'ann_1',
      message: 'Free delivery and installation in Bengaluru on orders above ₹30,000',
      linkUrl: '/delivery-and-installation',
      linkLabel: 'Details',
      position: 0,
      version: 3,
      createdAt: ago(30),
    }),
    bar({
      id: 'ann_2',
      message: 'Winter sale: up to 25% off sheesham and teak, 10 to 31 December',
      linkUrl: '/winter-sale-2026',
      linkLabel: 'Shop the sale',
      backgroundHex: '#7A1F1F',
      startsAt: ahead(2, 13.5),
      endsAt: ahead(24, 13.5),
      position: 0,
      createdAt: ago(2, 21),
    }),
    bar({
      id: 'ann_3',
      message: 'Track your delivery on the go: get the ClearWood app',
      linkUrl: 'https://play.google.com/store/apps/details?id=in.clearwood.app',
      linkLabel: 'Get the app',
      backgroundHex: '#1F2937',
      deviceVisibility: 'MOBILE_ONLY',
      position: 0,
      createdAt: ago(2),
    }),
    // Still on after its window closed; only the dates show it is over.
    bar({
      id: 'ann_4',
      message: 'Diwali sale: up to 30% off sheesham furniture and free cushion covers',
      linkUrl: '/diwali-sale-2026',
      linkLabel: 'Shop now',
      backgroundHex: '#B45309',
      startsAt: ago(36, 1),
      endsAt: ago(20, 10, 30),
      position: 0,
      version: 4,
      createdAt: ago(37),
    }),
    bar({
      id: 'ann_5',
      message: 'Winter sale starts 10 December. Subscribers shop a day early.',
      linkUrl: '/winter-sale-2026',
      linkLabel: 'Get early access',
      startsAt: ago(2, 21),
      endsAt: ahead(2, 13.5),
      position: 0,
      createdAt: ago(2, 20),
    }),
    bar({
      id: 'ann_6',
      message: 'Our Jubilee Hills experience centre in Hyderabad is now open',
      linkUrl: '/now-open-hyderabad',
      linkLabel: 'Plan a visit',
      isActive: false,
      position: 2,
      version: 2,
      createdAt: ago(62),
    }),
    bar({
      id: 'ann_7',
      message:
        'Heavy rain in Chennai: deliveries this week may run 2–3 days late. We will call you.',
      backgroundHex: '#FEF3C7',
      textHex: '#78350F',
      isDismissible: false,
      isActive: false,
      startsAt: ago(18),
      endsAt: ago(10),
      deviceVisibility: 'DESKTOP_ONLY',
      position: 3,
      version: 2,
      createdAt: ago(18, 2),
    }),
    bar({
      id: 'ann_8',
      message: 'Republic Day sale: up to 26% off, 24 to 28 January',
      linkUrl: '/republic-day-sale-2027',
      linkLabel: 'Set a reminder',
      startsAt: ahead(47),
      endsAt: ahead(51, 18),
      deviceVisibility: 'DESKTOP_ONLY',
      position: 4,
      createdAt: ago(0, 1, 30),
    }),
  ];
}

/* ----------------------------------------------------------------------------------------- FAQs */

function buildFaqCategories(): FaqCategoryRow[] {
  const group = (
    id: string,
    name: string,
    slug: string,
    description: string,
    position: number,
    isActive = true,
  ): FaqCategoryRow => ({
    id,
    name,
    slug,
    description,
    iconMediaId: null,
    position,
    isActive,
    version: 1,
  });
  return [
    group(
      'fc_orders',
      'Orders and payments',
      'orders-and-payments',
      'Paying, EMI, invoices and changes to an order.',
      0,
    ),
    group(
      'fc_delivery',
      'Delivery and installation',
      'delivery-and-installation',
      'Timelines, charges and what our fitters do.',
      1,
    ),
    group(
      'fc_care',
      'Wood care',
      'wood-care',
      'Cleaning, polishing and living with solid wood.',
      2,
    ),
    group(
      'fc_warranty',
      'Warranty and repairs',
      'warranty-and-repairs',
      'What is covered and how to claim.',
      3,
    ),
    group(
      'fc_custom',
      'Custom and made-to-order',
      'custom-and-made-to-order',
      'Sizes, woods, finishes and fabrics.',
      4,
    ),
    group(
      'fc_showrooms',
      'Experience centres',
      'experience-centres',
      'Visiting a showroom or the workshop.',
      5,
    ),
    group(
      'fc_bulk',
      'Bulk and office orders',
      'bulk-and-office-orders',
      'Offices, hotels and homestays.',
      6,
      false,
    ),
  ];
}

type FaqSpec = [
  group: string | null,
  visibility: FaqVisibility,
  question: string,
  answer: string,
  helpfulYes: number,
  helpfulNo: number,
  extra?: Partial<FaqRow>,
];

const FAQ_SPECS: readonly FaqSpec[] = [
  [
    'fc_orders',
    'PAYMENT',
    'Do you offer no-cost EMI?',
    'Yes. Orders above ₹25,000 can be paid in 3, 6, 9 or 12 no-cost monthly instalments on HDFC, ICICI, SBI, Axis and Kotak credit cards. The interest is paid by us and shown as a discount on your invoice.',
    412,
    18,
  ],
  [
    'fc_orders',
    'PAYMENT',
    'Which payment methods do you accept?',
    'UPI, all major credit and debit cards, netbanking and EMI. Orders above ₹2,00,000 can also be paid by bank transfer (NEFT or RTGS); our team shares the account details after you order.',
    288,
    6,
  ],
  [
    'fc_orders',
    'PAYMENT',
    'Can I pay cash on delivery?',
    'Cash on delivery is available in Bengaluru, Mumbai, Hyderabad, Chennai and Delhi NCR for orders up to ₹50,000, with 20% paid online as a booking amount.',
    356,
    41,
  ],
  [
    'fc_orders',
    'ORDER',
    'Will I get a GST invoice?',
    'Yes, every order comes with a GST invoice. Add your GSTIN at checkout and the invoice carries your business name, so that you can claim input tax credit.',
    198,
    3,
  ],
  [
    'fc_orders',
    'ORDER',
    'Can I change my order after placing it?',
    'Fabric, finish and size can be changed free of charge until production starts, usually within 48 hours of payment. Call us or reply to your order confirmation email.',
    143,
    12,
  ],
  [
    'fc_orders',
    'ORDER',
    'How do I cancel an order?',
    'Open the order under My orders and choose Cancel, or call us. Cancellation is free until production starts; after that a 20% charge applies because timber has been cut to your order.',
    167,
    29,
  ],
  [
    'fc_delivery',
    'SHIPPING',
    'How long does delivery take?',
    'Made-to-order pieces leave our workshop in 3 to 5 weeks. After dispatch, metro cities receive them in 3 to 5 days and the rest of India in 7 to 12 days. The estimate for your pincode is shown on every product page.',
    902,
    37,
  ],
  [
    'fc_delivery',
    'SHIPPING',
    'Is delivery free?',
    'Delivery is free across Bengaluru on orders above ₹30,000. Other metros pay ₹1,499 per order, free above ₹75,000. For other pincodes the charge is shown at checkout before you pay.',
    611,
    22,
  ],
  [
    'fc_delivery',
    'SHIPPING',
    'Do you deliver outside the metro cities?',
    'Yes, to more than 19,000 pincodes, including the North-East, Jammu and Kashmir and the Andaman Islands. Remote pincodes can take up to 21 days.',
    244,
    9,
  ],
  [
    'fc_delivery',
    'SHIPPING',
    'Is installation included?',
    'Beds, wardrobes, dining tables and TV units are installed free by our own team, who take the packaging away. Sofas and chairs arrive ready to use.',
    538,
    14,
  ],
  [
    'fc_delivery',
    'SHIPPING',
    'What if the sofa does not fit through my door?',
    'Tell us at checkout if there is no lift or the staircase is narrow. We check measurements before dispatch, and most of our sofas have legs and arms that come off.',
    176,
    8,
  ],
  [
    'fc_care',
    'CARE',
    'How do I clean sheesham furniture?',
    'Dust with a dry cotton cloth along the grain, wipe spills at once and avoid wet cloths and detergents. Polish with a wax-based polish twice a year.',
    321,
    5,
  ],
  [
    'fc_care',
    'CARE',
    'Will solid wood crack in an air-conditioned room?',
    'Our timber is kiln-dried to 10–12% moisture, which suits Indian homes with or without air-conditioning. Keep pieces away from direct AC vents and heaters.',
    187,
    9,
  ],
  [
    'fc_care',
    'CARE',
    'Why does my drawer stick during the monsoon?',
    'Wood absorbs moisture when humidity is high and releases it in dry months. A drawer that is tight in July usually runs freely again by October; if not, our technicians plane it free.',
    264,
    7,
  ],
  [
    'fc_care',
    'CARE',
    'Can I put hot dishes on a teak table?',
    'Please use trivets. Teak is tough, but heat can leave white marks on any lacquered finish.',
    133,
    4,
  ],
  [
    'fc_care',
    'PRODUCT',
    'Which polish should I use?',
    'The ClearWood Wood Polish and Care Kit, or any wax-based polish without silicone. Silicone sprays leave a film that makes refinishing difficult later.',
    92,
    2,
    { targetProductIdsJson: idList(['prd_63']) },
  ],
  [
    'fc_warranty',
    'WARRANTY',
    'What does the warranty cover?',
    'Three years on the frame and joinery against manufacturing defects, and one year on hydraulic fittings, drawer runners, hinges and upholstery.',
    377,
    10,
  ],
  [
    'fc_warranty',
    'WARRANTY',
    'How do I raise a warranty claim?',
    'Send photographs and your order number to care@clearwood.in or WhatsApp +91 98450 12345. In metro cities a technician usually visits within 7 working days.',
    205,
    6,
  ],
  [
    'fc_warranty',
    'WARRANTY',
    'Do you repair furniture bought elsewhere?',
    'Not at the moment. Our technicians only service ClearWood pieces, because we know how they were made.',
    61,
    23,
  ],
  [
    'fc_warranty',
    'WARRANTY',
    'Is fabric fading covered?',
    'No, fading from direct sunlight is not a manufacturing defect. Ask for a fade-resistant fabric if your sofa will sit by a window.',
    48,
    19,
  ],
  [
    'fc_custom',
    'PRODUCT',
    'Can I change the size of a product?',
    'Most tables, beds, wardrobes and sofas can be made up to 20% larger or smaller. Customisation usually adds 1 to 2 weeks and is priced before you pay.',
    289,
    8,
    { targetProductIdsJson: idList(['prd_26', 'prd_64', 'prd_10']) },
  ],
  [
    'fc_custom',
    'PRODUCT',
    'Can I choose a different wood or finish?',
    'Yes. Most pieces are available in sheesham, teak or mango wood, in natural, honey, walnut or espresso finishes. The price updates as you choose.',
    199,
    5,
  ],
  [
    'fc_custom',
    'GLOBAL',
    'How long do made-to-order pieces take?',
    'Three to five weeks in the workshop, plus delivery. We send photographs from the workshop before your piece is dispatched.',
    241,
    7,
  ],
  [
    'fc_custom',
    'CATEGORY',
    'Can I see fabric swatches before ordering?',
    'Yes. We post up to five swatches free anywhere in India, or you can see the full range at any experience centre.',
    156,
    3,
    { targetCategoryIdsJson: idList(['cat_sofas', 'cat_accent']) },
  ],
  [
    'fc_custom',
    'GLOBAL',
    'Can you make furniture from my own design?',
    'For orders above ₹1,00,000 our design team builds from your drawings or a photograph. Share them and we come back with a quote and a lead time.',
    112,
    14,
  ],
  [
    'fc_custom',
    'CATEGORY',
    'Do your beds fit standard Indian mattress sizes?',
    'Yes. Queen beds take a 60 × 78 inch mattress and king beds a 72 × 78 inch mattress. Other sizes are made on request.',
    174,
    2,
    { targetCategoryIdsJson: idList(['cat_beds']) },
  ],
  [
    'fc_showrooms',
    'GLOBAL',
    'Where are your experience centres?',
    'Bengaluru (Indiranagar and our Peenya workshop), Mumbai (Lower Parel and Bandra West), Hyderabad (Jubilee Hills), New Delhi (Kirti Nagar), Chennai (Anna Nagar) and Kochi (Panampilly Nagar). Pune opens in January 2027.',
    233,
    4,
  ],
  [
    'fc_showrooms',
    'GLOBAL',
    'Do I need an appointment to visit?',
    'No, walk in any time during opening hours. Book a slot if you would like a design consultant to yourself, especially at weekends.',
    121,
    3,
  ],
  [
    'fc_showrooms',
    'GLOBAL',
    'Can I visit the workshop?',
    'Yes, our Peenya workshop in Bengaluru welcomes visitors on Saturdays by appointment.',
    87,
    1,
  ],
  [
    'fc_bulk',
    'GLOBAL',
    'Do you supply offices, hotels and homestays?',
    'Yes. We have furnished more than 140 offices, boutique hotels and homestays. Share your floor plan and we send a quote within two working days.',
    64,
    2,
  ],
  [
    'fc_bulk',
    'GLOBAL',
    'Is there a discount on bulk orders?',
    'Orders of ten pieces or more, or above ₹5,00,000, get project pricing. Ask our projects team for a quote.',
    41,
    1,
  ],
  [
    null,
    'GLOBAL',
    'Do you sell gift cards?',
    'Yes, digital gift cards from ₹2,000 to ₹1,00,000, valid for a year online and in every experience centre.',
    57,
    9,
  ],
  [
    null,
    'GLOBAL',
    'Do you buy back old furniture?',
    'We run exchange offers a few times a year. Subscribe to our newsletter to hear about the next one.',
    22,
    17,
    { isActive: false },
  ],
  // Its group was deleted, so it shows under "Not in a group".
  [
    'fc_retired',
    'PRODUCT',
    'Is the Maharaja dining set available in teak?',
    'No. The Maharaja set is made only in hand-carved sheesham; teak cannot take the same depth of carving.',
    18,
    1,
    { targetProductIdsJson: idList(['prd_64']) },
  ],
  // Added last, and switched off until slot booking goes live.
  [
    'fc_delivery',
    'SHIPPING',
    'Can I choose my delivery date?',
    'We call you the day before dispatch to agree a two-hour slot. Deliveries run Monday to Saturday, 9 am to 7 pm.',
    98,
    11,
    { isActive: false },
  ],
];

function buildFaqs(): FaqRow[] {
  return FAQ_SPECS.map(
    ([group, visibility, question, answer, helpfulYes, helpfulNo, extra], index) => ({
      id: `faq_${index + 1}`,
      faqCategoryId: group,
      question,
      answer,
      visibility,
      position: index,
      isActive: true,
      targetProductIdsJson: null,
      targetCategoryIdsJson: null,
      helpfulYes,
      helpfulNo,
      version: 1,
      ...extra,
    }),
  );
}

/* ------------------------------------------------------------------------------- help centre */

function buildHelpCategories(): HelpCategoryRecord[] {
  const category = (
    id: string,
    name: string,
    slug: string,
    description: string | null,
    parentId: string | null,
    position: number,
    isActive = true,
  ): HelpCategoryRecord => ({
    id,
    name,
    slug,
    description,
    iconMediaId: null,
    parentId,
    position,
    isActive,
    depth: parentId ? 1 : 0,
    version: 1,
  });
  return [
    category(
      'hc_orders',
      'Orders and payments',
      'orders-and-payments',
      'Placing an order, paying, invoices and cancellations.',
      null,
      0,
    ),
    category('hc_payments', 'Payments and EMI', 'payments-and-emi', null, 'hc_orders', 0),
    category(
      'hc_cancellations',
      'Cancellations and refunds',
      'cancellations-and-refunds',
      null,
      'hc_orders',
      1,
    ),
    category(
      'hc_delivery',
      'Delivery and installation',
      'delivery-and-installation',
      'Timelines, tracking and what our fitters do.',
      null,
      1,
    ),
    category(
      'hc_tracking',
      'Tracking your delivery',
      'tracking-your-delivery',
      null,
      'hc_delivery',
      0,
    ),
    category(
      'hc_assembly',
      'Assembly and installation',
      'assembly-and-installation',
      null,
      'hc_delivery',
      1,
    ),
    category(
      'hc_care',
      'Care and maintenance',
      'care-and-maintenance',
      'Keeping wood and fabric looking new.',
      null,
      2,
    ),
    category('hc_wood', 'Solid wood care', 'solid-wood-care', null, 'hc_care', 0),
    category('hc_fabric', 'Fabric and upholstery', 'fabric-and-upholstery', null, 'hc_care', 1),
    category(
      'hc_warranty',
      'Warranty and service',
      'warranty-and-service',
      'Cover, claims and repairs.',
      null,
      3,
    ),
    category(
      'hc_account',
      'Your account',
      'your-account',
      'Sign-in, addresses and saved details.',
      null,
      4,
      false,
    ),
  ];
}

/** `GET /admin/cms/help/categories`: the tree, children under their parents, by position. */
function helpTree(rows: readonly HelpCategoryRecord[]): HelpCategoryNode[] {
  const sorted = [...rows].sort((a, b) => a.depth - b.depth || a.position - b.position);
  const nodes = new Map<string, HelpCategoryNode>(
    sorted.map((row) => [row.id, { ...row, children: [] }]),
  );
  const roots: HelpCategoryNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

/**
 * The help tree as the API sends it (U6): each node with its materialised path of slugs
 * (`faq.service.ts` buildPath, like the category tree) and its record stamps.
 */
function helpWire(nodes: readonly HelpCategoryNode[], parentPath: string | null = null): unknown[] {
  return nodes.map((node) => {
    const path = parentPath ? `${parentPath}/${node.slug}` : node.slug;
    return {
      ...recorded(node, ['createdAt', 'updatedAt', 'deletedAt']),
      path,
      children: helpWire(node.children, path),
    };
  });
}

/** An article's markdown as the HTML the API renders at write time: paragraphs and bold. */
function markdownHtml(markdown: string): string {
  const escape = (text: string) =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return markdown
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p>${escape(block).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')}</p>`)
    .join('');
}

type ArticleSpec = [
  category: string,
  slug: string,
  title: string,
  excerpt: string | null,
  body: string,
  status: HelpArticleRow['status'],
  viewCount: number,
  updatedDaysAgo: number,
  extra?: Partial<HelpArticleRow>,
];

function buildHelpArticles(): HelpArticleRow[] {
  const specs: ArticleSpec[] = [
    [
      'hc_orders',
      'how-to-place-an-order',
      'How to place an order online',
      'From choosing a finish to your confirmation email, in three steps.',
      lines(
        '## Placing an order',
        '1. Choose the wood, finish and size on the product page.',
        '2. Check the delivery estimate for your pincode.',
        '3. Pay with UPI, card, netbanking or EMI. The order is confirmed once the payment is captured.',
        '',
        'You get an email and an SMS with your order number, for example **CW-261204-0012**.',
      ),
      'PUBLISHED',
      4_812,
      40,
    ],
    [
      'hc_orders',
      'gst-invoice-for-business',
      'Getting a GST invoice for your business',
      'Add your GSTIN at checkout to claim input tax credit.',
      lines(
        'Add your **GSTIN** and registered business name at checkout. The invoice is issued in that name, with CGST and SGST (or IGST for other states) shown separately.',
        '',
        'Already ordered? Write to care@clearwood.in within 7 days of delivery and we reissue the invoice.',
      ),
      'PUBLISHED',
      2_206,
      64,
      { relatedArticleIdsJson: idList(['ha_4']) },
    ],
    [
      'hc_orders',
      'change-delivery-address',
      'Changing the delivery address after ordering',
      null,
      lines(
        'You can change the address free of charge until your order is dispatched, as long as the new pincode is in the same city.',
        '',
        '*Draft: confirm the inter-city transfer charge with logistics before publishing.*',
      ),
      'DRAFT',
      0,
      3,
    ],
    [
      'hc_payments',
      'paying-with-upi-cards-netbanking',
      'Paying with UPI, cards or netbanking',
      'Every way to pay, and what happens to your card details.',
      lines(
        'We accept:',
        '- UPI (Google Pay, PhonePe, Paytm, BHIM)',
        '- Visa, Mastercard, RuPay and American Express cards',
        '- Netbanking from 50+ banks',
        '',
        'Payments are processed by our payment partner; we never see your full card number.',
      ),
      'PUBLISHED',
      3_390,
      120,
    ],
    [
      'hc_payments',
      'no-cost-emi',
      'No-cost EMI: eligible cards and tenures',
      'Split orders above ₹25,000 into 3 to 12 instalments.',
      lines(
        'Orders above **₹25,000** can be split into 3, 6, 9 or 12 monthly instalments at no extra cost on HDFC, ICICI, SBI, Axis and Kotak credit cards.',
        '',
        'The interest is shown as an upfront discount on your invoice; your bank charges it back over the tenure.',
      ),
      'PUBLISHED',
      6_127,
      11,
      { relatedArticleIdsJson: idList(['ha_4']) },
    ],
    [
      'hc_cancellations',
      'cancel-before-production',
      'Cancelling an order before production starts',
      'Free until timber is cut, usually 48 hours after payment.',
      lines(
        'Open **My orders**, choose the order and select **Cancel**. Cancellation is free until production starts, usually within 48 hours of payment.',
        '',
        'After that a charge of 20% applies, because timber has been cut to your specification.',
      ),
      'PUBLISHED',
      1_984,
      58,
    ],
    [
      'hc_cancellations',
      'refund-timelines',
      'When will my refund reach my account?',
      'Refund times by payment method.',
      lines(
        '| Payment method | Time after cancellation |',
        '| --- | --- |',
        '| UPI | 1–3 working days |',
        '| Cards | 5–7 working days |',
        '| Netbanking | 5–7 working days |',
      ),
      'PUBLISHED',
      2_741,
      58,
      { relatedArticleIdsJson: idList(['ha_6']) },
    ],
    [
      'hc_delivery',
      'delivery-timelines-by-city',
      'Delivery timelines by city',
      'Metro cities in 3–5 days after dispatch; the rest of India in 7–12.',
      lines(
        '- **Bengaluru, Mumbai, Hyderabad, Chennai, Delhi NCR:** 3–5 days after dispatch',
        '- **Other state capitals:** 5–8 days',
        '- **Rest of India:** 7–12 days; remote pincodes up to 21 days',
        '',
        'Made-to-order pieces are dispatched 3–5 weeks after payment.',
      ),
      'PUBLISHED',
      9_455,
      4,
    ],
    [
      'hc_delivery',
      'preparing-for-delivery',
      'Preparing your home for a large delivery',
      null,
      lines(
        'Measure doorways, lift cars and staircase turns before you order. A three-seater sofa needs a doorway at least 80 cm wide.',
        '',
        'Tell us at checkout if there is no lift or the building restricts delivery hours.',
      ),
      'PUBLISHED',
      1_502,
      95,
    ],
    [
      'hc_tracking',
      'tracking-your-order',
      'Tracking your order and delivery slot',
      'Where to see your order and when we call.',
      'Every order has a tracking page under **My orders**. We call you the day before dispatch to agree a two-hour slot and share the driver’s number on the morning of delivery.',
      'PUBLISHED',
      7_118,
      21,
      { relatedArticleIdsJson: idList(['ha_8', 'ha_11']) },
    ],
    [
      'hc_tracking',
      'check-before-you-sign',
      'What to check before you sign for a delivery',
      null,
      'Open the packaging while our team is with you and check every surface. Note any damage on the delivery receipt and photograph it; we replace or repair the piece at no cost.',
      'PUBLISHED',
      1_276,
      140,
    ],
    [
      'hc_assembly',
      'what-installation-includes',
      'What our installation team does (and does not do)',
      'Assembly, levelling and taking the packaging away.',
      lines(
        'Our fitters assemble beds, wardrobes, dining tables and TV units, level them and take the packaging away.',
        '',
        'They do not drill into walls, move existing furniture or carry pieces above the fourth floor without a lift.',
      ),
      'PUBLISHED',
      2_093,
      33,
    ],
    [
      'hc_assembly',
      'wall-mounting',
      'Wall-mounting TV units and mirrors',
      null,
      lines(
        'Wall-mounting is available in Bengaluru and Mumbai for ₹799 per piece.',
        '',
        '*Draft: waiting for the fixing guide from the product team.*',
      ),
      'DRAFT',
      0,
      9,
    ],
    [
      'hc_wood',
      'sheesham-in-the-monsoon',
      'Caring for sheesham in the monsoon',
      'Why drawers stick in July, and what to do about it.',
      lines(
        'Sheesham absorbs moisture when humidity is high. Keep rooms ventilated, wipe surfaces dry and avoid plastic covers that trap damp.',
        '',
        'A drawer that sticks in July usually runs freely again by October.',
      ),
      'PUBLISHED',
      3_604,
      150,
    ],
    [
      'hc_wood',
      'water-rings-on-teak',
      'Removing water rings from a teak table',
      null,
      lines(
        '1. Lay a cotton cloth over the ring.',
        '2. Press a warm (not hot) iron on it for 5 seconds.',
        '3. Check, and repeat until the ring fades.',
        '',
        'Finish with a little wax polish.',
      ),
      'PUBLISHED',
      2_871,
      77,
    ],
    [
      'hc_wood',
      'using-the-care-kit',
      'Using the ClearWood polish and care kit',
      null,
      lines(
        'The kit holds 200 ml of wax polish, a lint-free cloth and a soft brush for carvings.',
        '',
        '*Draft: add photographs.*',
      ),
      'DRAFT',
      0,
      1,
    ],
    [
      'hc_fabric',
      'cleaning-fabric-sofas',
      'Cleaning fabric sofas and removing stains',
      'Weekly care and what to do about tea and curry stains.',
      lines(
        'Vacuum cushions weekly with a soft brush. Blot spills at once with a dry cloth; do not rub.',
        '',
        'For tea or curry stains, dab with one spoon of mild detergent in a cup of lukewarm water, then blot dry.',
      ),
      'PUBLISHED',
      4_022,
      26,
    ],
    [
      'hc_warranty',
      'warranty-cover',
      'What the three-year warranty covers',
      'Frames and joinery for three years; fittings for one.',
      lines(
        '- **3 years:** frame and joinery',
        '- **1 year:** hydraulic fittings, drawer runners, hinges, upholstery',
        '',
        'Water damage, termite damage and fading from sunlight are not covered.',
      ),
      'PUBLISHED',
      3_317,
      58,
      { relatedArticleIdsJson: idList(['ha_19', 'ha_20']) },
    ],
    [
      'hc_warranty',
      'raising-a-warranty-claim',
      'Raising a warranty claim',
      null,
      'Send photographs and your order number to care@clearwood.in or WhatsApp +91 98450 12345. In metro cities a technician usually visits within 7 working days.',
      'PUBLISHED',
      1_861,
      58,
    ],
    [
      'hc_warranty',
      'warranty-before-april-2024',
      'Warranty terms for orders before April 2024',
      null,
      'Orders placed before 1 April 2024 carry a one-year warranty on frame and joinery. These terms are kept for reference.',
      'ARCHIVED',
      412,
      250,
    ],
    [
      'hc_account',
      'resetting-your-password',
      'Resetting your password',
      null,
      'Choose **Forgot password** on the sign-in page and enter your email. *Replaced by OTP sign-in in 2026.*',
      'ARCHIVED',
      655,
      200,
    ],
    [
      'hc_account',
      'saving-addresses-and-gstin',
      'Saving addresses and GSTIN to your account',
      null,
      'Save up to five delivery addresses and one GSTIN under **My account › Addresses**.',
      'DRAFT',
      0,
      30,
    ],
  ];
  const positions = new Map<string, number>();
  return specs.map(
    (
      [category, slug, title, excerpt, bodyMarkdown, status, viewCount, updatedDaysAgo, extra],
      index,
    ) => {
      const position = positions.get(category) ?? 0;
      positions.set(category, position + 1);
      const published = status !== 'DRAFT';
      return {
        id: `ha_${index + 1}`,
        helpCategoryId: category,
        slug,
        title,
        excerpt,
        bodyMarkdown,
        status,
        position,
        viewCount,
        helpfulYes: published ? Math.round(viewCount / 23) : 0,
        helpfulNo: published ? Math.round(viewCount / 190) : 0,
        relatedArticleIdsJson: null,
        seoTitle: published ? `${title} | ClearWood help` : null,
        seoDescription: excerpt,
        publishedAt: published ? ago(updatedDaysAgo + 90) : null,
        version: published ? 3 : 1,
        updatedAt: ago(updatedDaysAgo, 2),
        ...extra,
      };
    },
  );
}

/* ------------------------------------------------------------------------------ testimonials */

type TestimonialSpec = [
  customerId: string,
  quote: string,
  ratingBp: number | null,
  productId: string | null,
  isFeatured: boolean,
  capturedDaysAgo: number,
  extra?: Partial<TestimonialRow>,
];

function buildTestimonials(): TestimonialRow[] {
  const specs: TestimonialSpec[] = [
    [
      'cus_1',
      'We sat on the Kaveri sofa at the Indiranagar centre for twenty minutes before ordering. Five weeks later it arrived exactly as we had specified, sheesham with a deep teal fabric, and the installation team even took the packaging away.',
      50_000,
      'prd_1',
      true,
      34,
    ],
    [
      'cus_2',
      'Our Bandra flat is not large, so we asked for the Trikon dining table eight inches narrower. No fuss, no extra charge, and it fits the alcove perfectly.',
      50_000,
      'prd_26',
      true,
      58,
    ],
    [
      'cus_4',
      'Chennai humidity ruins cheap wardrobes within a year. Two monsoons in, the doors of our Aranya wardrobe still close without a gap.',
      45_000,
      'prd_8',
      true,
      120,
    ],
    [
      'cus_5',
      'Delivery was a day late, but they called to tell me before I had to ask. The bed is rock solid, not a single creak.',
      40_000,
      'prd_38',
      true,
      76,
    ],
    [
      'cus_17',
      'I specify ClearWood for my clients because I can call the workshop and speak to the carpenter who will build the piece. That is rare now.',
      50_000,
      null,
      true,
      210,
      { authorRole: 'Interior designer' },
    ],
    [
      'cus_8',
      'We ordered two more sets of the Amber chairs for Eid guests. They matched the ones we bought three years ago exactly.',
      45_000,
      'prd_43',
      false,
      190,
    ],
    [
      'cus_10',
      'The bookshelf holds my entire Malayalam library and has not bowed an inch.',
      50_000,
      'prd_13',
      false,
      260,
    ],
    [
      'cus_11',
      'One leg of the coffee table arrived scratched. I sent a photo on Tuesday and a technician refinished it at home on Friday.',
      45_000,
      'prd_19',
      true,
      95,
    ],
    [
      'cus_12',
      'We furnished our café in Sector 17 with ClearWood tables. Eighteen months of daily service and the tops still look new.',
      50_000,
      'prd_51',
      true,
      150,
      { authorRole: 'Café owner' },
    ],
    [
      'cus_19',
      'Good wardrobe, but the delivery slot changed twice. Customer care was polite and the assembly was quick.',
      35_000,
      'prd_56',
      false,
      44,
      { isActive: false },
    ],
    [
      'cus_14',
      'Delivery to Bhubaneswar took eighteen days, which they had told me upfront. The bed was worth the wait.',
      45_000,
      'prd_7',
      false,
      61,
    ],
    [
      'cus_33',
      'We bought the Maharaja dining set for my parents’ fortieth anniversary. The carving is extraordinary, and the whole family gathers around it now.',
      50_000,
      'prd_64',
      true,
      4,
      { mediaIdsJson: idList(['med_up_whatsapp', 'med_p64_lifestyle']) },
    ],
    [
      'cus_6',
      'Visited the Peenya workshop with my father, a retired carpenter. He approved, which is the highest praise I can give.',
      null,
      null,
      false,
      300,
    ],
  ];
  return specs.map(
    ([customerId, quote, ratingBp, productId, isFeatured, capturedDaysAgo, extra], index) => {
      const author = customer(customerId);
      return {
        id: `tst_${index + 1}`,
        authorName: author.name,
        authorLocation: author.city,
        authorRole: null,
        avatarMediaId: null,
        quote,
        ratingBp,
        productId,
        mediaIdsJson: null,
        isFeatured,
        position: index,
        isActive: true,
        capturedAt: ago(capturedDaysAgo),
        version: 1,
        ...extra,
      };
    },
  );
}

/* ------------------------------------------------------------------------------------- stores */

const DAYS: readonly OpeningHours['day'][] = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

/** Opening hours as `openingHoursJson`; a closed day is stored as 00:00–00:00 with `closed`. */
function hours(
  opens: string,
  closes: string,
  exceptions: Partial<Record<OpeningHours['day'], [string, string] | 'closed'>> = {},
): string {
  return JSON.stringify(
    DAYS.map((day): OpeningHours => {
      const exception = exceptions[day];
      if (exception === 'closed') return { day, opens: '00:00', closes: '00:00', closed: true };
      const [from, to] = exception ?? [opens, closes];
      return { day, opens: from, closes: to, closed: false };
    }),
  );
}

function buildStores(): StoreRow[] {
  const store = (
    fields: Pick<
      StoreRow,
      | 'id'
      | 'name'
      | 'slug'
      | 'addressLine1'
      | 'city'
      | 'state'
      | 'stateCode'
      | 'pincode'
      | 'position'
    > &
      Partial<StoreRow>,
  ): StoreRow => ({
    addressLine2: null,
    phone: null,
    email: null,
    mapsUrl: null,
    latitude: null,
    longitude: null,
    openingHoursJson: null,
    mediaIdsJson: null,
    isActive: true,
    isFlagship: false,
    version: 1,
    ...fields,
  });
  return [
    store({
      id: 'str_blr_indiranagar',
      name: 'ClearWood Experience Centre, Indiranagar',
      slug: 'clearwood-indiranagar',
      addressLine1: '1124, 100 Feet Road, HAL 2nd Stage',
      addressLine2: 'Indiranagar',
      city: 'Bengaluru',
      state: 'Karnataka',
      stateCode: 'KA',
      pincode: '560038',
      phone: '+91 80 4718 2201',
      email: 'indiranagar@clearwood.in',
      mapsUrl: 'https://maps.google.com/?q=12.9719,77.6412',
      latitude: 12.9719,
      longitude: 77.6412,
      openingHoursJson: hours('10:30', '20:30'),
      mediaIdsJson: idList(['med_store_indiranagar']),
      isFlagship: true,
      position: 0,
      version: 4,
    }),
    store({
      id: 'str_blr_peenya',
      name: 'ClearWood Workshop and Studio, Peenya',
      slug: 'clearwood-peenya-workshop',
      addressLine1: 'Plot 14, Peenya Industrial Area Phase 2',
      addressLine2: 'Near Peenya Metro Station',
      city: 'Bengaluru',
      state: 'Karnataka',
      stateCode: 'KA',
      pincode: '560058',
      phone: '+91 80 4718 2200',
      email: 'workshop@clearwood.in',
      mapsUrl: 'https://maps.google.com/?q=13.0285,77.5197',
      latitude: 13.0285,
      longitude: 77.5197,
      openingHoursJson: hours('09:30', '18:00', { SAT: ['10:00', '16:00'], SUN: 'closed' }),
      position: 1,
      version: 2,
    }),
    store({
      id: 'str_mum_lower_parel',
      name: 'ClearWood Experience Centre, Lower Parel',
      slug: 'clearwood-lower-parel',
      addressLine1: 'Unit 3, Kamala Mills Compound, Senapati Bapat Marg',
      addressLine2: 'Lower Parel West',
      city: 'Mumbai',
      state: 'Maharashtra',
      stateCode: 'MH',
      pincode: '400013',
      phone: '+91 22 6971 4400',
      email: 'lowerparel@clearwood.in',
      mapsUrl: 'https://maps.google.com/?q=19.0007,72.8258',
      latitude: 19.0007,
      longitude: 72.8258,
      openingHoursJson: hours('11:00', '20:00', { MON: 'closed' }),
      position: 2,
      version: 3,
    }),
    store({
      id: 'str_mum_bandra',
      name: 'ClearWood Studio, Bandra West',
      slug: 'clearwood-bandra',
      addressLine1: '24, Hill Road',
      addressLine2: 'Bandra West',
      city: 'Mumbai',
      state: 'Maharashtra',
      stateCode: 'MH',
      pincode: '400050',
      phone: '+91 22 6971 4410',
      email: 'bandra@clearwood.in',
      mapsUrl: 'https://maps.google.com/?q=19.0544,72.8337',
      latitude: 19.0544,
      longitude: 72.8337,
      openingHoursJson: hours('11:00', '21:00'),
      mediaIdsJson: idList(['med_store_bandra']),
      position: 3,
    }),
    store({
      id: 'str_hyd_jubilee_hills',
      name: 'ClearWood Experience Centre, Jubilee Hills',
      slug: 'clearwood-jubilee-hills',
      addressLine1: 'Plot 1271, Road No. 36',
      addressLine2: 'Jubilee Hills',
      city: 'Hyderabad',
      state: 'Telangana',
      stateCode: 'TG',
      pincode: '500033',
      phone: '+91 40 4852 7700',
      email: 'jubileehills@clearwood.in',
      mapsUrl: 'https://maps.google.com/?q=17.4316,78.4076',
      latitude: 17.4316,
      longitude: 78.4076,
      openingHoursJson: hours('10:30', '20:30'),
      position: 4,
    }),
    store({
      id: 'str_del_kirti_nagar',
      name: 'ClearWood Experience Centre, Kirti Nagar',
      slug: 'clearwood-kirti-nagar',
      addressLine1: '18/4, Furniture Market Road',
      addressLine2: 'Kirti Nagar',
      city: 'New Delhi',
      state: 'Delhi',
      stateCode: 'DL',
      pincode: '110015',
      phone: '+91 11 4123 9900',
      email: 'kirtinagar@clearwood.in',
      mapsUrl: 'https://maps.google.com/?q=28.6539,77.1418',
      latitude: 28.6539,
      longitude: 77.1418,
      openingHoursJson: hours('10:00', '19:30', { SUN: ['11:00', '18:00'] }),
      position: 5,
      version: 2,
    }),
    store({
      id: 'str_che_anna_nagar',
      name: 'ClearWood Experience Centre, Anna Nagar',
      slug: 'clearwood-anna-nagar',
      addressLine1: 'AE-42, 2nd Avenue',
      addressLine2: 'Anna Nagar',
      city: 'Chennai',
      state: 'Tamil Nadu',
      stateCode: 'TN',
      pincode: '600040',
      phone: '+91 44 4962 3300',
      email: 'annanagar@clearwood.in',
      mapsUrl: 'https://maps.google.com/?q=13.0850,80.2101',
      latitude: 13.085,
      longitude: 80.2101,
      openingHoursJson: hours('10:00', '21:00'),
      position: 6,
    }),
    store({
      id: 'str_kochi_panampilly',
      name: 'ClearWood Studio, Panampilly Nagar',
      slug: 'clearwood-kochi',
      addressLine1: '36/1950, Avenue Road',
      addressLine2: 'Panampilly Nagar',
      city: 'Kochi',
      state: 'Kerala',
      stateCode: 'KL',
      pincode: '682036',
      phone: '+91 484 405 6600',
      email: 'kochi@clearwood.in',
      mapsUrl: 'https://maps.google.com/?q=9.9581,76.2953',
      latitude: 9.9581,
      longitude: 76.2953,
      openingHoursJson: hours('10:00', '19:00', { SUN: 'closed' }),
      position: 7,
    }),
    // Fitted out, not open yet: hidden from the store locator until January.
    store({
      id: 'str_pune_baner',
      name: 'ClearWood Experience Centre, Baner (opening January 2027)',
      slug: 'clearwood-baner',
      addressLine1: 'Shop 7, Sai Capital, Baner Road',
      addressLine2: 'Baner',
      city: 'Pune',
      state: 'Maharashtra',
      stateCode: 'MH',
      pincode: '411045',
      isActive: false,
      position: 8,
    }),
  ];
}

/* --------------------------------------------------------------------------------- navigation */

const MENUS: readonly { id: string; key: NavigationMenuKey; name: string }[] = [
  { id: 'nav_main', key: 'MAIN', name: 'Main navigation' },
  { id: 'nav_footer_primary', key: 'FOOTER_PRIMARY', name: 'Footer — Customer care' },
  { id: 'nav_footer_secondary', key: 'FOOTER_SECONDARY', name: 'Footer — Policies' },
  { id: 'nav_mobile', key: 'MOBILE', name: 'Mobile menu' },
  { id: 'nav_top_bar', key: 'TOP_BAR', name: 'Top bar' },
];

function buildMenus(): MenuRow[] {
  return MENUS.map((menu) => ({ ...menu, isActive: true }));
}

type Target = Pick<MenuItemRow, 'type'> & Partial<MenuItemRow>;
const toCategory = (categoryId: string): Target => ({ type: 'CATEGORY', categoryId });
const toCollection = (collectionId: string): Target => ({ type: 'COLLECTION', collectionId });
const toPage = (slug: string): Target => ({ type: 'PAGE', url: `/${slug}` });
const toUrl = (url: string): Target => ({ type: 'URL', url });
const toForm = (leadFormKey: string): Target => ({ type: 'LEAD_FORM', leadFormKey });

interface ItemSpec {
  label?: string;
  target: Target;
  children?: ItemSpec[];
}

/** A menu's items, depth first; a CATEGORY item is labelled with the category's name by default. */
function itemsOf(menuId: string, specs: readonly ItemSpec[]): MenuItemRow[] {
  const prefix = menuId.replace(/^nav_/, 'ni_');
  const out: MenuItemRow[] = [];
  const walk = (level: readonly ItemSpec[], parentId: string | null) =>
    level.forEach((spec, position) => {
      const id = `${prefix}_${out.length + 1}`;
      const named = spec.target.categoryId ? categoryById(spec.target.categoryId)?.name : undefined;
      out.push({
        menuId,
        parentId,
        label: spec.label ?? named ?? id,
        position,
        isActive: true,
        isHighlighted: false,
        badgeText: null,
        badgeColor: null,
        url: null,
        categoryId: null,
        collectionId: null,
        leadFormKey: null,
        iconMediaId: null,
        menuColumn: null,
        openInNewTab: false,
        ...spec.target,
        id,
      });
      if (spec.children) walk(spec.children, id);
    });
  walk(specs, null);
  return out;
}

function buildMenuItems(): MenuItemRow[] {
  const room = (categoryId: string, menuColumn: number, children: string[]): ItemSpec => ({
    target: { ...toCategory(categoryId), menuColumn },
    children: children.map((id) => ({ target: toCategory(id) })),
  });
  return [
    ...itemsOf('nav_main', [
      {
        label: 'Furniture',
        target: toUrl('/products'),
        children: [
          room('cat_living', 1, ['cat_sofas', 'cat_coffee', 'cat_tv', 'cat_accent']),
          room('cat_bedroom', 2, ['cat_beds', 'cat_wardrobes', 'cat_bedside']),
          {
            target: { ...toCategory('cat_dining'), menuColumn: 3 },
            children: [
              { target: toCategory('cat_dining_tables') },
              { target: toCategory('cat_dining_chairs') },
              { target: { ...toCategory('cat_bar'), isActive: false } },
            ],
          },
          room('cat_study', 4, ['cat_desks', 'cat_bookshelves']),
          room('cat_outdoor', 5, ['cat_swings']),
          room('cat_decor', 5, ['cat_mirrors', 'cat_lamps']),
        ],
      },
      {
        label: 'New arrivals',
        target: {
          ...toCollection('col_3'),
          isHighlighted: true,
          badgeText: 'New',
          badgeColor: '#15803D',
        },
      },
      {
        label: 'Winter sale',
        target: {
          ...toCollection('col_2'),
          isHighlighted: true,
          badgeText: 'From 10 Dec',
          badgeColor: '#B91C1C',
        },
      },
      { label: 'Diwali deals', target: { ...toCollection('col_4'), isActive: false } },
      { label: 'Christmas hosting', target: toCollection('col_24') },
      { label: 'Care kits', target: toCategory('cat_care') },
      { label: 'Home interiors', target: toForm('home-interiors') },
      { label: 'Bulk orders', target: toForm('bulk-order') },
      { label: 'Experience centres', target: toPage('experience-centres') },
    ]),
    ...itemsOf('nav_footer_primary', [
      {
        label: 'Help',
        target: { ...toUrl('/help'), menuColumn: 1 },
        children: [
          { label: 'Help centre', target: toUrl('/help') },
          { label: 'Track your order', target: toUrl('/account/orders') },
          { label: 'FAQs', target: toUrl('/faqs') },
          { label: 'Delivery and installation', target: toPage('delivery-and-installation') },
          { label: 'Care guide', target: toPage('care-guide-sheesham') },
        ],
      },
      {
        label: 'Company',
        target: { ...toPage('about-us'), menuColumn: 2 },
        children: [
          { label: 'About us', target: toPage('about-us') },
          { label: 'Careers', target: { ...toPage('careers'), badgeText: 'Hiring' } },
          { label: 'Trade programme', target: toPage('trade-programme') },
          { label: 'Bulk orders for offices', target: toPage('bulk-orders-for-offices') },
          { label: 'Become a partner', target: toForm('become-a-partner') },
        ],
      },
      {
        label: 'Visit us',
        target: { ...toPage('experience-centres'), menuColumn: 3 },
        children: [
          { label: 'Book a design consultation', target: toForm('home-interiors') },
          { label: 'Call +91 80 4718 2200', target: toUrl('tel:+918047182200') },
          { label: 'Email care@clearwood.in', target: toUrl('mailto:care@clearwood.in') },
          {
            label: 'Instagram',
            target: {
              ...toUrl('https://www.instagram.com/clearwood.furnitures'),
              openInNewTab: true,
            },
          },
        ],
      },
    ]),
    ...itemsOf('nav_footer_secondary', [
      { label: 'Delivery and installation', target: toPage('delivery-and-installation') },
      { label: 'Cancellation policy', target: toPage('cancellation-policy') },
      { label: 'Warranty', target: toPage('warranty') },
      { label: 'Privacy policy', target: toPage('privacy-policy') },
      { label: 'Terms and conditions', target: toPage('terms-and-conditions') },
    ]),
    ...itemsOf('nav_mobile', [
      {
        label: 'Shop by room',
        target: toUrl('/products'),
        children: ['cat_living', 'cat_bedroom', 'cat_dining', 'cat_study'].map((id) => ({
          target: toCategory(id),
        })),
      },
      {
        label: 'Winter sale',
        target: { ...toCollection('col_2'), badgeText: 'Sale', badgeColor: '#B91C1C' },
      },
      { label: 'Experience centres', target: toPage('experience-centres') },
      { label: 'Help', target: toUrl('/help') },
      { label: 'Call us', target: toUrl('tel:+918047182200') },
    ]),
    ...itemsOf('nav_top_bar', [
      {
        label: 'Free delivery in Bengaluru on orders above ₹30,000',
        target: { ...toPage('delivery-and-installation'), isHighlighted: true },
      },
      {
        label: 'Talk to us: +91 80 4718 2200',
        target: { ...toUrl('tel:+918047182200'), badgeText: 'Mon–Sat 10–8' },
      },
      { label: 'Track order', target: toUrl('/account/orders') },
      {
        label: 'Winter sale: up to 25% off, 10 to 31 December',
        target: { ...toPage('winter-sale-2026'), isActive: false },
      },
    ]),
  ];
}

/* ------------------------------------------------------------------------------ site settings */

/** `GET /admin/content/settings`: the content, seo and cms groups plus the optional keys. */
function buildSettings(): SiteSettings {
  return {
    'site.contact_phone': '+91 80 4718 2200',
    'site.whatsapp_number': '919845012345',
    'site.support_email': 'care@clearwood.in',
    'site.address':
      'ClearWood Furnitures Pvt. Ltd., Plot 14, Peenya Industrial Area Phase 2, Bengaluru, Karnataka 560058',
    'site.gstin_display': '29AABCC1234D1ZP',
    'site.business_hours': 'Monday to Saturday, 10 am to 8 pm. Sundays 11 am to 6 pm.',
    'site.social.instagram': 'https://www.instagram.com/clearwood.furnitures',
    'site.social.facebook': 'https://www.facebook.com/clearwoodfurnitures',
    'site.social.youtube': 'https://www.youtube.com/@clearwoodfurnitures',
    'site.social.pinterest': 'https://in.pinterest.com/clearwoodfurnitures',
    'site.social.linkedin': 'https://www.linkedin.com/company/clearwood-furnitures',
    'site.announcement_enabled': true,
    'site.newsletter_enabled': true,
    'site.usp_lines': [
      'Built to order in solid sheesham, teak and mango wood',
      'Free delivery and installation in Bengaluru above ₹30,000',
      'Three-year warranty on every frame and joint',
      'Eight experience centres in six cities',
      'No-cost EMI up to 12 months',
    ],
    'seo.default_title_template': '%s | ClearWood Furnitures',
    'seo.default_description':
      'Solid sheesham, teak and mango wood furniture, built to order in our own workshops and delivered with free installation across India.',
    'seo.og_default_media_id': 'med_seed_og',
    'seo.robots_extra': lines('Disallow: /search', 'Disallow: /*?utm_'),
    'seo.google_site_verification': 'q8Zt1F0xYhK3c9V2mB7nR4sL6pW5aE0dJ1uT8yG2oXk',
    'cms.whitelisted_iframe_hosts': 'www.youtube.com,www.youtube-nocookie.com,player.vimeo.com',
    [ASSISTED_ENQUIRY_FORM_SETTING]: 'bulk-order',
    [TYPICAL_ETA_DAYS_SETTING]: { min: 7, max: 21 },
  };
}

/* ------------------------------------------------------------------------------ block types */

const REFERENCE_KINDS = ['categoryIds', 'collectionIds', 'productIds', 'faqIds'] as const;

/** `GET /admin/cms/block-types`: the shared registry's manifest, exactly as the API sends it. */
const BLOCK_TYPES: BlockTypeInfo[] = blockRegistryManifest().map((entry) => ({
  ...entry,
  referenceFields: Object.fromEntries(
    REFERENCE_KINDS.flatMap((kind): [string, string[]][] => {
      const paths = entry.referenceFields[kind];
      return paths ? [[kind, paths]] : [];
    }),
  ),
}));

/* ---------------------------------------------------------------------------------- preview */

const asText = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;
const asTexts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '') : [];
const asNumber = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const asRecords = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((v): v is Record<string, unknown> => typeof v === 'object' && v !== null)
    : [];

/** The size an image of this kind is uploaded at (the seed's prefix says what it is). */
function sizeOf(seed: string): [number, number] {
  if (seed.endsWith('_mobile')) return [1080, 1350];
  if (/^(insta|icon|badge|avatar|sw|brand|up)_/.test(seed)) return [800, 800];
  if (/^(hero|bnr|banner|bn|cat|col)_/.test(seed)) return [1920, 720];
  return [1200, 800];
}

/** A media id resolved the way the page renderer resolves it (`mediaDto`). */
function mediaOf(id: unknown, altText: unknown = null) {
  const mediaId = asText(id);
  if (!mediaId?.startsWith('med_')) return null;
  const seed = mediaId.slice(4);
  const [width, height] = sizeOf(seed);
  return {
    id: mediaId,
    url: mediaUrl(seed, width, height),
    width,
    height,
    altText: asText(altText) ?? null,
    blurhash: null,
    lqip: null,
    dominantColorHex: null,
    mimeType: 'image/webp',
    sources: [480, 960].map((w) => ({
      label: w === 480 ? 'sm' : 'md',
      path: `cms/${seed}-${w}.webp`,
      url: mediaUrl(seed, w, Math.round((w * height) / width)),
      width: w,
      height: Math.round((w * height) / width),
      format: 'webp',
      deviceTarget: 'ALL',
    })),
  };
}

function productImage(product: ProductRef): ProductImageDto {
  return {
    mediaId: `med_${product.id.replace('prd_', 'p')}_front`,
    url: mediaUrl(product.image, 600, 600),
    alt: product.name,
    width: 1200,
    height: 1200,
    blurhash: null,
    lqip: null,
    dominantColorHex: null,
    focalPoint: null,
    sources: [320, 600].map((size) => ({
      label: size === 320 ? 'thumb' : 'card',
      format: 'webp',
      url: mediaUrl(product.image, size, size),
      width: size,
      height: size,
    })),
  };
}

function productCard(product: ProductRef): ProductCardDto {
  const n = Number(product.id.replace(/\D/g, ''));
  const category = categoryById(product.categoryId);
  const savings = product.mrpPaise ? product.mrpPaise - product.pricePaise : 0;
  const madeToOrder = product.categoryId !== 'cat_care';
  return {
    id: product.id,
    slug: product.slug,
    sku: product.sku,
    name: product.name,
    subtitle: null,
    shortDescription: null,
    brandId: product.brandId,
    brandName: BRANDS.find((brand) => brand.id === product.brandId)?.name ?? null,
    primaryCategorySlug: category?.slug ?? null,
    primaryCategoryName: category?.name ?? null,
    image: productImage(product),
    hoverImage: null,
    currency: 'INR',
    pricePaise: product.pricePaise,
    indexedMinPricePaise: product.pricePaise,
    indexedMaxPricePaise: product.pricePaise,
    compareAtPricePaise: product.mrpPaise,
    savingsPaise: savings,
    savingsPercentBp: product.mrpPaise ? Math.round((savings / product.mrpPaise) * 10_000) : 0,
    priceNote: null,
    inStock: product.stock > 0,
    stockStatus:
      product.stock === 0 ? 'MADE_TO_ORDER' : product.stock <= 2 ? 'LOW_STOCK' : 'IN_STOCK',
    isMadeToOrder: madeToOrder,
    leadTimeDays: madeToOrder ? 21 + (n % 3) * 7 : null,
    allowCustomization: madeToOrder,
    manufacturedInHouse: product.brandId === 'brd_clearwood',
    ratingAvgBp: 40_000 + ((n * 1_371) % 10_000),
    ratingCount: 4 + ((n * 17) % 160),
    soldCount: 12 + ((n * 53) % 900),
    isNewArrival: n > 50,
    isFeatured: false,
    isBestSeller: n % 7 === 1,
    badges: [],
    variantCount: 1 + (n % 4),
    swatches: [],
  };
}

function inCategory(product: ProductRef, categoryId: string): boolean {
  return (
    product.categoryId === categoryId || categoryById(product.categoryId)?.parentId === categoryId
  );
}

/** The products a grid, carousel or collection block resolves to: live ones only. */
function productsFor(config: Record<string, unknown>, limit: number): ProductCardDto[] {
  const explicit = asTexts(config.productIds);
  const collection = asText(config.collectionId);
  const category = asText(config.categoryId);
  const ids =
    explicit.length > 0
      ? explicit
      : collection
        ? collectionMembers(collection)
        : category
          ? PRODUCTS.filter((product) => inCategory(product, category)).map((p) => p.id)
          : [];
  return ids
    .map((id) => productById(id))
    .filter((product): product is ProductRef => product !== undefined && live(product))
    .slice(0, limit)
    .map(productCard);
}

function bannerDto(banner: BannerRecord) {
  return {
    id: banner.id,
    name: banner.name,
    placement: banner.placement,
    mediaId: banner.mediaId,
    mobileMediaId: banner.mobileMediaId,
    media: mediaOf(banner.mediaId, banner.altText),
    mobileMedia: mediaOf(banner.mobileMediaId, banner.altText),
    altText: banner.altText,
    headline: banner.headline,
    subheadline: banner.subheadline,
    ctaLabel: banner.ctaLabel,
    ctaUrl: banner.ctaUrl,
    ctaStyle: banner.ctaStyle,
    backgroundHex: banner.backgroundHex,
    textHex: banner.textHex,
    position: banner.position,
    deviceVisibility: banner.deviceVisibility,
  };
}

/** What one block resolves to in the page renderer (`data` beside the stored `config`). */
function blockData(world: ContentWorld, block: PageBlock): Record<string, unknown> {
  const config = block.config;
  const withMedia = (key: 'mediaId' | 'iconMediaId') => (entry: Record<string, unknown>) => ({
    ...entry,
    media: mediaOf(entry.mediaId ?? entry[key], entry.altText),
  });
  switch (block.type) {
    case 'HERO_SLIDER':
      return {
        slides: asRecords(config.slides).map((slide) => ({
          ...slide,
          media: mediaOf(slide.mediaId, slide.altText),
          mobileMedia: mediaOf(slide.mobileMediaId, slide.altText),
        })),
        banners: sortBanners(world.banners)
          .filter(
            (banner) =>
              banner.placement === 'HOME_HERO' &&
              banner.isActive &&
              banner.deviceVisibility !== 'MOBILE_ONLY' &&
              inWindow(banner.startsAt, banner.endsAt),
          )
          .map(bannerDto),
      };
    case 'CATEGORY_CIRCLES':
      return {
        categories: asTexts(config.categoryIds).flatMap((id) => {
          const category = categoryById(id);
          if (!category) return [];
          const parent = category.parentId ? categoryById(category.parentId) : undefined;
          return [
            {
              id: category.id,
              slug: category.slug,
              name: category.name,
              path: parent ? `${parent.slug}/${category.slug}` : category.slug,
              productCount: PRODUCTS.filter((p) => live(p) && inCategory(p, id)).length,
              icon: null,
            },
          ];
        }),
      };
    case 'FEATURED_COLLECTION':
    case 'COUNTDOWN_DEAL': {
      const collection = COLLECTIONS.find((entry) => entry.id === asText(config.collectionId));
      return {
        collection: collection
          ? {
              id: collection.id,
              slug: collection.slug,
              name: collection.name,
              description: null,
              banner: mediaOf(COLLECTION_ART[collection.id]),
            }
          : null,
        products: productsFor(config, asNumber(config.limit, 8)),
      };
    }
    case 'PRODUCT_GRID':
    case 'PRODUCT_CAROUSEL':
      return { products: productsFor(config, asNumber(config.limit, 8)) };
    case 'FAQ_ACCORDION': {
      const explicit = asTexts(config.faqIds);
      const faqs =
        explicit.length > 0
          ? explicit.flatMap((id) => world.faqs.filter((faq) => faq.id === id))
          : world.faqs.filter((faq) => faq.isActive && faq.visibility === config.visibility);
      return { faqs: faqs.slice(0, asNumber(config.limit, 6)) };
    }
    case 'TESTIMONIALS': {
      const explicit = asTexts(config.testimonialIds);
      const chosen =
        explicit.length > 0
          ? explicit.flatMap((id) => world.testimonials.filter((row) => row.id === id))
          : sortTestimonials(world.testimonials).filter(
              (row) => row.isActive && (config.featuredOnly === false || row.isFeatured),
            );
      return {
        testimonials: chosen.slice(0, asNumber(config.limit, 6)).map((row) => ({
          id: row.id,
          authorName: row.authorName,
          authorLocation: row.authorLocation,
          authorRole: row.authorRole,
          quote: row.quote,
          ratingBp: row.ratingBp,
          isFeatured: row.isFeatured,
          avatar: mediaOf(row.avatarMediaId, row.authorName),
        })),
      };
    }
    case 'STORE_LOCATOR': {
      const explicit = asTexts(config.storeIds);
      const chosen =
        explicit.length > 0
          ? explicit.flatMap((id) => world.stores.filter((store) => store.id === id))
          : sortStores(world.stores).filter((store) => store.isActive);
      return {
        stores: chosen.map((store) => ({
          ...store,
          images: asTexts(store.mediaIdsJson ? JSON.parse(store.mediaIdsJson) : []).flatMap(
            (id) => {
              const media = mediaOf(id, store.name);
              return media ? [media] : [];
            },
          ),
        })),
      };
    }
    case 'BRAND_STRIP':
      return {
        brands: asTexts(config.brandIds).flatMap((id) =>
          BRANDS.filter((brand) => brand.id === id).map((brand) => ({
            ...brand,
            logo: mediaOf(med(`brand_${brand.slug.split('-')[0]}`), brand.name),
          })),
        ),
      };
    case 'BANNER_FULL':
    case 'IMAGE_WITH_TEXT':
    case 'LEAD_FORM_CTA':
    case 'VIDEO_EMBED':
      return {
        media: mediaOf(config.mediaId ?? config.posterMediaId, config.altText),
        mobileMedia: mediaOf(config.mobileMediaId, config.altText),
      };
    case 'BANNER_SPLIT':
      return { panels: asRecords(config.panels).map(withMedia('mediaId')) };
    case 'USP_STRIP':
      return { items: asRecords(config.items).map(withMedia('iconMediaId')) };
    case 'TRUST_BADGES':
    case 'INSTAGRAM_GRID':
      return { items: asRecords(config.items).map(withMedia('mediaId')) };
    default:
      return {};
  }
}

/** `POST …/pages/{id}/preview`: the page as the storefront would render it, drafts included. */
function previewOf(world: ContentWorld, page: CmsPage): Record<string, unknown> {
  return {
    id: page.id,
    slug: page.slug,
    title: page.title,
    type: page.type,
    status: page.status,
    excerpt: page.excerpt,
    seo: {
      title: page.seoTitle ?? page.title,
      description: page.seoDescription,
      keywords: page.seoKeywords,
      canonicalUrl: page.canonicalUrl,
      noIndex: page.noIndex,
      ogMedia: mediaOf(page.ogMediaId),
    },
    heroMedia: mediaOf(page.heroMediaId),
    publishedAt: page.publishedAt,
    updatedAt: page.updatedAt,
    pricingBasis: 'DEFAULT_GROUP',
    blocks: [...page.blocks]
      .sort((a, b) => a.position - b.position)
      .map((block) => ({
        id: block.id,
        type: block.type,
        position: block.position,
        deviceVisibility: block.deviceVisibility,
        anchorId: block.anchorId,
        cssClass: block.cssClass,
        config: block.config,
        data: blockData(world, block),
      })),
  };
}

/* ------------------------------------------------------------------------- SEO and sitemap */

const SEO_TYPES = ['PAGE', 'PRODUCT', 'CATEGORY', 'COLLECTION', 'HELP_ARTICLE'];

interface SeoSubject {
  title: string;
  description: string | null;
  canonical: string;
  noIndex: boolean;
  ogMediaId: string | null;
  updatedAt: string;
}

function seoSubject(world: ContentWorld, type: string, id: string): SeoSubject | null {
  switch (type) {
    case 'PAGE': {
      const page = world.pages.find((entry) => entry.id === id);
      return page
        ? {
            title: page.seoTitle ?? page.title,
            description: page.seoDescription,
            canonical: page.canonicalUrl ?? `${SITE}/${page.slug}`,
            noIndex: page.noIndex,
            ogMediaId: page.ogMediaId,
            updatedAt: page.updatedAt,
          }
        : null;
    }
    case 'HELP_ARTICLE': {
      const article = world.helpArticles.find((entry) => entry.id === id);
      return article
        ? {
            title: article.seoTitle ?? article.title,
            description: article.seoDescription ?? article.excerpt,
            canonical: `${SITE}/help/articles/${article.slug}`,
            noIndex: article.status !== 'PUBLISHED',
            ogMediaId: null,
            updatedAt: article.updatedAt,
          }
        : null;
    }
    case 'PRODUCT': {
      const product = productById(id);
      return product
        ? {
            title: product.name,
            description: null,
            canonical: `${SITE}/products/${product.slug}`,
            noIndex: !live(product),
            ogMediaId: null,
            updatedAt: ago(2 + (Number(product.id.replace(/\D/g, '')) % 40)),
          }
        : null;
    }
    case 'CATEGORY': {
      const category = categoryById(id);
      return category
        ? {
            title: category.name,
            description: null,
            canonical: `${SITE}/${category.slug}`,
            noIndex: !category.isActive,
            ogMediaId: null,
            updatedAt: ago(30),
          }
        : null;
    }
    default:
      return null;
  }
}

/** `GET /admin/seo/preview/{type}/{id}`: the meta tags the storefront renders (seo.service). */
function seoPreview(world: ContentWorld, rawType: string, id: string): FakeReply {
  const type = rawType.toUpperCase();
  if (!SEO_TYPES.includes(type)) {
    return {
      status: 422,
      error: {
        code: 'VALIDATION_ERROR',
        message: `Unknown entity type "${rawType}"`,
        details: { known: SEO_TYPES },
      },
    };
  }
  const subject = seoSubject(world, type, id);
  if (!subject) return { data: { found: false } };
  const template = world.settings['seo.default_title_template'];
  const fallback = world.settings['seo.default_description'];
  const ogDefault = world.settings['seo.og_default_media_id'];
  const title =
    typeof template === 'string' && template.includes('%s')
      ? template.replace('%s', subject.title)
      : subject.title;
  const description = subject.description ?? (typeof fallback === 'string' ? fallback : null);
  return {
    data: {
      found: true,
      entityType: type,
      title,
      description,
      canonical: subject.canonical,
      noIndex: subject.noIndex,
      robots: subject.noIndex ? 'noindex, nofollow' : 'index, follow',
      openGraph: {
        title,
        description,
        url: subject.canonical,
        type: type === 'PRODUCT' ? 'product' : 'website',
        mediaId:
          subject.ogMediaId ?? (typeof ogDefault === 'string' && ogDefault ? ogDefault : null),
      },
      twitter: { card: 'summary_large_image', title, description },
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': type === 'PRODUCT' ? 'Product' : 'WebPage',
        name: subject.title,
        description,
        url: subject.canonical,
        dateModified: subject.updatedAt,
      },
    },
  };
}

/** `POST /admin/seo/sitemap/rebuild`: the URLs each sitemap section lists, by its predicates. */
function sitemapSections(world: ContentWorld): { sections: Record<string, number> } {
  const liveCategory = (id: string | null): boolean => {
    const category = id ? categoryById(id) : undefined;
    return (
      !!category && category.isActive && (!category.parentId || liveCategory(category.parentId))
    );
  };
  return {
    sections: {
      products: PRODUCTS.filter(live).length,
      categories: CATEGORIES.filter((category) => liveCategory(category.id)).length,
      collections: COLLECTIONS.filter((collection) => collection.live).length,
      pages: world.pages.filter(
        (page) =>
          page.status === 'PUBLISHED' &&
          !page.noIndex &&
          inWindow(page.publishedAt, page.expiresAt),
      ).length,
      help: world.helpArticles.filter((article) => article.status === 'PUBLISHED').length,
    },
  };
}

/* ----------------------------------------------------------------------------- page writes */

/** One entry of `details.blockers` in a 422 PAGE_NOT_PUBLISHABLE (pageService.publishBlockers). */
interface PageBlocker {
  code: string;
  blockId?: string;
  blockType?: string;
  /** What the API puts here: the validator's details object, not a sentence. */
  detail?: unknown;
}

interface BodyIssue {
  path: readonly (string | number)[];
  code: string;
  message: string;
}

/** The API's validation middleware: a 422 listing every issue of the request body. */
function invalidBody(issues: readonly BodyIssue[]): FakeReply {
  return {
    status: 422,
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: issues.map((issue) => ({
        location: 'body',
        path: issue.path.join('.'),
        code: issue.code,
        message: issue.message,
      })),
    },
  };
}

/** `AppError.validation` thrown by a service, with the service's own details. */
const refused = (message: string, details: unknown): FakeReply => ({
  status: 422,
  error: { code: 'VALIDATION_ERROR', message, details },
});

const slugTaken = (slug: string): FakeReply => ({
  status: 409,
  error: {
    code: 'SLUG_TAKEN',
    message: `Another page already uses "${slug}"`,
    details: { slug, field: 'slug' },
  },
});

const notPublishable = (message: string, blockers: PageBlocker[]): FakeReply => ({
  status: 422,
  error: { code: 'PAGE_NOT_PUBLISHABLE', message, details: { blockers } },
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The keys a PATCH body sent: zod leaves the absent ones undefined, and the API ignores those. */
function sentFields<T extends object>(input: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}

/** The API's CMS_MAX_BLOCKS_PER_PAGE and CMS_MAX_REVISIONS defaults. */
const MAX_BLOCKS_PER_PAGE = 40;
const MAX_REVISIONS = 30;

/** Block fields holding markup, sanitised on save (blockValidator's HTML_FIELDS). */
const HTML_FIELDS: Partial<Record<BlockType, readonly string[]>> = {
  CUSTOM_HTML: ['html'],
  RICH_TEXT: ['html'],
};

/** A rough stand-in for the API's allowlist sanitiser: scripts, handlers and javascript: links go. */
const sanitizeMarkup = (html: string): string =>
  html
    .replace(/<(script|style)\b[\s\S]*?(<\/\1\s*>|$)/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+(href|src)\s*=\s*("\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '');

type BlockCheck =
  | { ok: true; config: Record<string, unknown>; rawConfig: Record<string, unknown> | null }
  | { ok: false; reply: FakeReply };

/** blockValidator.validate on save: the tolerant config schema, then markup sanitised. */
function checkBlockConfig(type: BlockType, input: unknown): BlockCheck {
  const parsed = BLOCK_REGISTRY[type].configSchema.safeParse(input ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      reply: refused(`Block ${type} has an invalid config`, {
        type,
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      }),
    };
  }
  const data: unknown = parsed.data;
  const config: Record<string, unknown> = isRecord(data) ? { ...data } : {};
  let rawConfig: Record<string, unknown> | null = null;
  for (const field of HTML_FIELDS[type] ?? []) {
    const value = config[field];
    if (typeof value !== 'string' || value === '') continue;
    const clean = sanitizeMarkup(value);
    // The admin's original is kept so the editor shows what they wrote, not the cleaned copy.
    if (clean !== value) rawConfig = { ...(rawConfig ?? {}), [field]: value };
    config[field] = clean;
  }
  return { ok: true, config, rawConfig };
}

/** Collections of the catalog world that are switched on and not deleted (the API's live check). */
const ACTIVE_COLLECTION_IDS: ReadonlySet<string> = new Set(
  [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 21, 22, 23, 24, 26, 29].map(
    (n) => `col_${n}`,
  ),
);

/** cmsReferenceRepository: whether a referenced entity still exists and is live. */
function isLiveReference(
  world: ContentWorld,
  kind: (typeof REFERENCE_KINDS)[number],
  id: string,
): boolean {
  switch (kind) {
    case 'productIds': {
      const product = productById(id);
      return product !== undefined && live(product);
    }
    case 'categoryIds':
      return categoryById(id)?.isActive === true;
    case 'collectionIds':
      return ACTIVE_COLLECTION_IDS.has(id);
    case 'faqIds':
      return world.faqs.some((faq) => faq.id === id && faq.isActive);
  }
}

/**
 * pageService.publishBlockers: every reason the page cannot go live, recomputed from its blocks —
 * the stricter publish schema per active block, then one reference check across the page.
 */
function publishBlockersOf(world: ContentWorld, page: CmsPage): PageBlocker[] {
  const blockers: PageBlocker[] = [];
  if (page.blocks.length === 0) blockers.push({ code: 'NO_BLOCKS' });
  if (!page.title.trim()) blockers.push({ code: 'NO_TITLE' });
  const ready: { type: BlockType; config: unknown }[] = [];
  for (const block of page.blocks) {
    if (!block.isActive) continue;
    const parsed = publishSchemaFor(block.type).safeParse(block.config);
    if (parsed.success) {
      const config: unknown = parsed.data;
      ready.push({ type: block.type, config });
    } else {
      blockers.push({
        code: 'BLOCK_INCOMPLETE',
        blockId: block.id,
        blockType: block.type,
        detail: {
          type: block.type,
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
      });
    }
  }
  const missing = ready.flatMap(({ type, config }) => {
    const references = referencesIn(type, config);
    return REFERENCE_KINDS.flatMap((kind) => {
      const ids = references[kind].filter((id) => !isLiveReference(world, kind, id));
      return ids.length > 0 ? [{ kind, blockType: type, ids }] : [];
    });
  });
  if (missing.length > 0) blockers.push({ code: 'BLOCK_REFERENCE_MISSING', detail: { missing } });
  return blockers;
}

/** A saved version, written by the API on every publish (pageService.writeRevision). */
/** Backend Part G (D3, BC-53): what customers see of a page, as `AdminPageDto` says it. */
const PAGE_TRANSITIONS: Readonly<Record<PageStatus, readonly PageAction[]>> = {
  DRAFT: ['PUBLISH', 'SCHEDULE'],
  SCHEDULED: ['PUBLISH', 'SCHEDULE', 'UNPUBLISH', 'DISCARD_CHANGES'],
  PUBLISHED: ['PUBLISH', 'SCHEDULE', 'UNPUBLISH', 'DISCARD_CHANGES'],
  ARCHIVED: ['PUBLISH', 'SCHEDULE'],
};

function publicationOf(page: CmsPage): {
  state: PagePublicationState;
  liveFrom: string | null;
  liveUntil: string | null;
} {
  if (page.status !== 'PUBLISHED' && page.status !== 'SCHEDULED') {
    return { state: 'NOT_LIVE', liveFrom: null, liveUntil: null };
  }
  const liveFrom =
    page.status === 'SCHEDULED' ? (page.publishedAt ?? page.scheduledAt) : page.publishedAt;
  const liveUntil = page.expiresAt;
  const state: PagePublicationState = isPast(liveUntil)
    ? 'ENDED'
    : isFuture(liveFrom)
      ? 'SCHEDULED'
      : page.status === 'SCHEDULED' && liveFrom === null
        ? 'NOT_LIVE'
        : 'LIVE';
  return { state, liveFrom, liveUntil };
}

/** A page as the admin API answers it: its draft, and how it stands against what is live. */
function adminPage(page: CmsPage) {
  const hasUnpublishedChanges = false;
  const live = page.status === 'PUBLISHED' || page.status === 'SCHEDULED';
  return {
    ...page,
    liveSlug: live ? page.slug : null,
    ...publicationOf(page),
    hasUnpublishedChanges,
    allowedActions: PAGE_TRANSITIONS[page.status].filter(
      (action) => action !== 'DISCARD_CHANGES' || hasUnpublishedChanges,
    ),
    blocks: page.blocks.map((block) => ({ version: 1, ...block })),
  };
}

/** Backend Part G (a315325): the parsed lists the CMS rows carry beside their JSON texts. */
const parsedIds = (json: string | null): string[] => {
  if (!json) return [];
  const value: unknown = JSON.parse(json);
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
};
const parsedHours = (json: string | null): OpeningHours[] => {
  if (!json) return [];
  const value: unknown = JSON.parse(json);
  return Array.isArray(value) ? (value as OpeningHours[]) : [];
};

function writeRevision(world: ContentWorld, page: CmsPage, account: FakeAccount, note: string) {
  const saved = world.revisions[page.id] ?? [];
  const version = saved.reduce((top, revision) => Math.max(top, revision.version), 0) + 1;
  const editor = ADMINS.find((admin) => admin.email === account.email);
  world.revisions[page.id] = [
    ...saved,
    {
      id: `rev_${page.id.replace(/^pg_/, '')}_${version}`,
      version,
      editedById: editor?.id ?? null,
      editedByName: account.name,
      note,
      createdAt: ago(0),
    },
  ].slice(-MAX_REVISIONS);
}

const sortBlocks = (page: CmsPage): void => {
  page.blocks.sort((a, b) => a.position - b.position);
};

/** `POST /admin/cms/pages`: a draft with no blocks; the slug must be free. */
function createPage(world: ContentWorld, body: unknown): FakeReply {
  const parsed = pageCreateSchema.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error.issues);
  const input = parsed.data;
  if (world.pages.some((page) => page.slug === input.slug)) return slugTaken(input.slug);
  const numbers = world.pages.map((page) => Number(/^pg_(\d+)$/.exec(page.id)?.[1] ?? 0));
  const page: CmsPage = {
    id: `pg_${Math.max(0, ...numbers) + 1}`,
    slug: input.slug,
    title: input.title,
    type: input.type,
    status: 'DRAFT',
    isSystem: false,
    noIndex: input.noIndex,
    publishedAt: null,
    scheduledAt: null,
    expiresAt: null,
    updatedAt: ago(0),
    template: input.template ?? null,
    excerpt: input.excerpt ?? null,
    heroMediaId: input.heroMediaId ?? null,
    ogMediaId: input.ogMediaId ?? null,
    seoTitle: input.seoTitle ?? null,
    seoDescription: input.seoDescription ?? null,
    seoKeywords: input.seoKeywords ?? null,
    canonicalUrl: input.canonicalUrl ?? null,
    viewCount: 0,
    version: 0,
    blocks: [],
  };
  world.pages.push(page);
  return { status: 201, data: adminPage(page) };
}

/** `PATCH /admin/cms/pages/{id}`: optimistic locking on `version` (409 STALE_RESOURCE). */
function updatePage(world: ContentWorld, id: string, body: unknown): FakeReply {
  const parsed = pageUpdateSchema.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error.issues);
  const page = world.pages.find((entry) => entry.id === id);
  if (!page) return notFound('Page');
  const { version, ...changes } = parsed.data;
  if (
    changes.slug !== undefined &&
    world.pages.some((other) => other.id !== id && other.slug === changes.slug)
  ) {
    return slugTaken(changes.slug);
  }
  if (version !== page.version) {
    return {
      status: 409,
      error: {
        code: 'STALE_RESOURCE',
        message: 'This page was changed by someone else — reload and try again',
        details: { entity: 'Page', id, yourVersion: version, currentVersion: page.version },
      },
    };
  }
  const sent: Partial<CmsPage> = sentFields(changes);
  Object.assign(page, sent, { version: page.version + 1, updatedAt: ago(0) });
  return { data: adminPage(page) };
}

/** `POST …/blocks`: appended unless a position is given; caps per page and per type. */
function addBlock(world: ContentWorld, pageId: string, body: unknown): FakeReply {
  const parsed = blockCreateSchema.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error.issues);
  const page = world.pages.find((entry) => entry.id === pageId);
  if (!page) return notFound('Page');
  const input = parsed.data;
  if (page.blocks.length >= MAX_BLOCKS_PER_PAGE) {
    return refused(`A page may hold at most ${MAX_BLOCKS_PER_PAGE} blocks`, {
      max: MAX_BLOCKS_PER_PAGE,
    });
  }
  const counts = new Map<BlockType, number>();
  for (const { type } of [...page.blocks, { type: input.type }]) {
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  for (const [type, count] of counts) {
    const max = BLOCK_REGISTRY[type].maxPerPage;
    if (max !== undefined && count > max) {
      return refused(`A page may have at most ${max} ${type} block(s)`, { type, count, max });
    }
  }
  const checked = checkBlockConfig(input.type, input.config);
  if (!checked.ok) return checked.reply;
  world.blocksCreated += 1;
  page.blocks.push({
    id: `blk_new_${world.blocksCreated}`,
    type: input.type,
    position:
      input.position ?? page.blocks.reduce((top, block) => Math.max(top, block.position), -1) + 1,
    isActive: input.isActive,
    deviceVisibility: input.deviceVisibility,
    config: checked.config,
    rawConfig: checked.rawConfig,
    startsAt: input.startsAt?.toISOString() ?? null,
    endsAt: input.endsAt?.toISOString() ?? null,
    anchorId: input.anchorId ?? null,
    cssClass: input.cssClass ?? null,
  });
  sortBlocks(page);
  return { status: 201, data: adminPage(page) };
}

/** `PATCH …/blocks/{blockId}`: only the fields sent; a new config is validated like a new block. */
function updateBlock(
  world: ContentWorld,
  pageId: string,
  blockId: string,
  body: unknown,
): FakeReply {
  const parsed = blockUpdateSchema.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error.issues);
  const page = world.pages.find((entry) => entry.id === pageId);
  const block = page?.blocks.find((entry) => entry.id === blockId);
  if (!page || !block) return notFound('Block');
  const input = parsed.data;
  const type = input.type ?? block.type;
  if (input.config !== undefined || input.type) {
    const checked = checkBlockConfig(type, input.config ?? block.config);
    if (!checked.ok) return checked.reply;
    block.config = checked.config;
    block.rawConfig = checked.rawConfig;
  }
  block.type = type;
  if (input.position !== undefined) block.position = input.position;
  if (input.isActive !== undefined) block.isActive = input.isActive;
  if (input.deviceVisibility) block.deviceVisibility = input.deviceVisibility;
  if (input.startsAt !== undefined) block.startsAt = input.startsAt?.toISOString() ?? null;
  if (input.endsAt !== undefined) block.endsAt = input.endsAt?.toISOString() ?? null;
  if (input.anchorId !== undefined) block.anchorId = input.anchorId ?? null;
  if (input.cssClass !== undefined) block.cssClass = input.cssClass ?? null;
  sortBlocks(page);
  return { data: adminPage(page) };
}

/** `DELETE …/blocks/{blockId}`: the others keep their positions. */
function removeBlock(world: ContentWorld, pageId: string, blockId: string): FakeReply {
  const page = world.pages.find((entry) => entry.id === pageId);
  const index = page ? page.blocks.findIndex((entry) => entry.id === blockId) : -1;
  if (!page || index < 0) return notFound('Block');
  page.blocks.splice(index, 1);
  return { data: adminPage(page) };
}

/** `POST …/blocks/reorder`: one transaction; ids that are not on the page are skipped. */
function reorderBlocks(world: ContentWorld, pageId: string, body: unknown): FakeReply {
  const parsed = blockReorderSchema.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error.issues);
  const page = world.pages.find((entry) => entry.id === pageId);
  if (!page) return notFound('Page');
  for (const { id, position } of parsed.data.order) {
    const block = page.blocks.find((entry) => entry.id === id);
    if (block) block.position = position;
  }
  sortBlocks(page);
  return { data: adminPage(page) };
}

/** `POST …/publish`: refused with every blocker, else a version is saved and the page goes live. */
function publishPage(world: ContentWorld, id: string, account: FakeAccount): FakeReply {
  const page = world.pages.find((entry) => entry.id === id);
  if (!page) return notFound('Page');
  const blockers = publishBlockersOf(world, page);
  if (blockers.length > 0) {
    return notPublishable('This page is not ready to be published', blockers);
  }
  writeRevision(world, page, account, 'published');
  page.status = 'PUBLISHED';
  page.publishedAt = page.publishedAt ?? ago(0);
  page.scheduledAt = null;
  page.updatedAt = ago(0);
  return { data: adminPage(page) };
}

/** `POST …/unpublish`: back to draft; the API keeps the dates. */
function unpublishPage(world: ContentWorld, id: string): FakeReply {
  const page = world.pages.find((entry) => entry.id === id);
  if (!page) return notFound('Page');
  page.status = 'DRAFT';
  page.updatedAt = ago(0);
  return { data: adminPage(page) };
}

/** `POST …/schedule`: the same gate as publishing; no version is saved until it goes live. */
function schedulePage(world: ContentWorld, id: string, body: unknown): FakeReply {
  const parsed = pageScheduleSchema.safeParse(body);
  if (!parsed.success) return invalidBody(parsed.error.issues);
  const page = world.pages.find((entry) => entry.id === id);
  if (!page) return notFound('Page');
  const blockers = publishBlockersOf(world, page);
  if (blockers.length > 0) {
    return notPublishable('This page is not ready to be scheduled', blockers);
  }
  const scheduledAt = parsed.data.scheduledAt.toISOString();
  page.status = 'SCHEDULED';
  page.scheduledAt = scheduledAt;
  page.publishedAt = scheduledAt;
  page.expiresAt = parsed.data.expiresAt?.toISOString() ?? null;
  page.updatedAt = ago(0);
  return { data: adminPage(page) };
}

/* -------------------------------------------------------------------------------- ordering */

/** The API's orders: banners and announcements by position, newest first on a tie (DISPLAY_ORDER). */
const sortBanners = (rows: readonly BannerRecord[]) =>
  [...rows].sort(
    (a, b) =>
      cmp(a.placement, b.placement) ||
      a.position - b.position ||
      cmp(b.createdAt, a.createdAt) ||
      cmp(a.id, b.id),
  );
const sortTestimonials = (rows: readonly TestimonialRow[]) =>
  [...rows].sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured) || a.position - b.position);
const sortStores = (rows: readonly StoreRow[]) =>
  [...rows].sort((a, b) => Number(b.isFlagship) - Number(a.isFlagship) || a.position - b.position);
const TRUE_VALUES = ['true', '1', 'yes'];

/* ------------------------------------------------------------------------------------ routes */

/** The fixture world for the content registry module. */
export function registerContent(api: FakeApi): void {
  const world = createWorld();
  const routes = endpoints.content;
  const findPage = (id: string | undefined) => world.pages.find((page) => page.id === id);

  api.serve(routes.pages, (call) =>
    paginate([...world.pages].sort((a, b) => cmp(b.updatedAt, a.updatedAt)).map(adminPage), call, {
      search: (page) => [page.title, page.slug],
      filters: {
        status: (page, value) => page.status === value,
        type: (page, value) => page.type === value,
      },
    }),
  );
  api.serve(routes.page, ({ params }) => {
    const page = findPage(params.id);
    return page ? { data: adminPage(page) } : notFound('Page');
  });
  api.serve(routes.revisions, (call) => {
    const page = findPage(call.params.id);
    if (!page) return notFound('Page');
    const saved = [...(world.revisions[page.id] ?? [])].sort((a, b) => b.version - a.version);
    return all(saved, call);
  });
  api.serve(routes.blockTypes, () => ({ data: BLOCK_TYPES }));
  api.serve(routes.previewPage, ({ params }) => {
    const page = findPage(params.id);
    return page ? { data: previewOf(world, page) } : notFound('Page');
  });
  api.serve(routes.seoPreview, ({ params }) =>
    seoPreview(world, params.type ?? '', params.id ?? ''),
  );
  api.serve(routes.rebuildSitemap, () => ({ data: sitemapSections(world) }));
  api.serve(routes.createPage, ({ body }) => createPage(world, body));
  api.serve(routes.updatePage, ({ params, body }) => updatePage(world, params.id ?? '', body));
  api.serve(routes.publishPage, ({ params, account }) =>
    publishPage(world, params.id ?? '', account),
  );
  api.serve(routes.unpublishPage, ({ params }) => unpublishPage(world, params.id ?? ''));
  api.serve(routes.schedulePage, ({ params, body }) => schedulePage(world, params.id ?? '', body));
  api.serve(routes.addBlock, ({ params, body }) => addBlock(world, params.id ?? '', body));
  api.serve(routes.updateBlock, ({ params, body }) =>
    updateBlock(world, params.id ?? '', params.blockId ?? '', body),
  );
  api.serve(routes.removeBlock, ({ params }) =>
    removeBlock(world, params.id ?? '', params.blockId ?? ''),
  );
  api.serve(routes.reorderBlocks, ({ params, body }) =>
    reorderBlocks(world, params.id ?? '', body),
  );

  api.serve(routes.banners, (call) =>
    paginate(
      sortBanners(world.banners).map((banner) => ({
        ...recorded(banner, ['deletedAt']),
        targetCategoryIds: parsedIds(banner.targetCategoryIdsJson),
        targetCollectionIds: parsedIds(banner.targetCollectionIdsJson),
      })),
      call,
      {
        filters: {
          placement: (banner, value) => banner.placement === value,
          isActive: (banner, value) => banner.isActive === TRUE_VALUES.includes(value),
        },
      },
    ),
  );
  api.serve(routes.bannerStats, ({ params }) => {
    const banner = world.banners.find((entry) => entry.id === params.id);
    return banner ? { data: bannerStats(banner) } : notFound('Banner');
  });
  api.serve(routes.announcements, (call) =>
    all(
      [...world.announcements]
        .sort((a, b) => a.position - b.position || cmp(b.createdAt, a.createdAt) || cmp(a.id, b.id))
        .map((row) => recorded(row, ['updatedAt', 'deletedAt'])),
      call,
    ),
  );

  api.serve(routes.faqs, (call) =>
    all(
      narrow(
        [...world.faqs]
          .sort((a, b) => a.position - b.position || cmp(a.id, b.id))
          .map((faq, index) => ({
            viewCount: faq.isActive ? 40 + ((index * 37) % 400) : 0,
            ...recorded(faq, ['createdAt', 'updatedAt', 'deletedAt']),
            targetProductIds: parsedIds(faq.targetProductIdsJson),
            targetCategoryIds: parsedIds(faq.targetCategoryIdsJson),
          })),
        call.url,
        {
          filters: {
            visibility: (faq, value) => faq.visibility === value,
            categoryId: (faq, value) => faq.faqCategoryId === value,
          },
        },
      ),
      call,
    ),
  );
  api.serve(routes.faqCategories, (call) =>
    all(
      [...world.faqCategories]
        .sort((a, b) => a.position - b.position)
        .map((row) => recorded(row, ['createdAt', 'updatedAt', 'deletedAt'])),
      call,
    ),
  );

  api.serve(routes.helpCategories, (call) => all(helpWire(helpTree(world.helpCategories)), call));
  api.serve(routes.helpArticles, (call) =>
    all(
      narrow(
        [...world.helpArticles]
          .sort((a, b) => a.position - b.position || cmp(a.title, b.title))
          .map((article) => ({
            ...recorded(article, ['createdAt', 'deletedAt']),
            bodyHtml: markdownHtml(article.bodyMarkdown),
            relatedArticleIds: parsedIds(article.relatedArticleIdsJson),
          })),
        call.url,
        {
          filters: {
            categoryId: (article, value) => article.helpCategoryId === value,
            status: (article, value) => article.status === value,
          },
        },
      ),
      call,
    ),
  );

  const stamps = ['createdAt', 'updatedAt', 'deletedAt'] as const;
  api.serve(routes.testimonials, (call) =>
    all(
      sortTestimonials(world.testimonials).map((row) => ({
        ...recorded(row, stamps),
        mediaIds: parsedIds(row.mediaIdsJson),
      })),
      call,
    ),
  );
  api.serve(routes.stores, (call) =>
    all(
      sortStores(world.stores).map((row) => ({
        ...recorded(row, stamps),
        openingHours: parsedHours(row.openingHoursJson),
        mediaIds: parsedIds(row.mediaIdsJson),
      })),
      call,
    ),
  );

  api.serve(routes.menus, (call) =>
    all(
      [...world.menus]
        .sort((a, b) => cmp(a.key, b.key))
        .map((menu) => ({ ...recorded(menu, ['createdAt', 'updatedAt']), version: 1 })),
      call,
    ),
  );
  api.serve(routes.menu, ({ params }) => {
    const menu = world.menus.find((entry) => entry.key === params.key);
    if (!menu) return notFound('Navigation menu');
    const items = world.menuItems
      .filter((item) => item.menuId === menu.id)
      .sort(
        (a, b) =>
          (a.parentId === null ? 0 : 1) - (b.parentId === null ? 0 : 1) ||
          cmp(a.parentId ?? '', b.parentId ?? '') ||
          a.position - b.position,
      )
      .map((item) => recorded(item, ['createdAt', 'updatedAt']));
    return { data: { ...recorded(menu, ['createdAt', 'updatedAt']), version: 1, items } };
  });

  api.serve(routes.settings, () => ({ data: world.settings }));
}
