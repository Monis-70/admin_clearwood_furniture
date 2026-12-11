import type { BlockType } from '@shared/enums';

/**
 * The storefront recipe's advice for each block (its HOME_CMS_RECIPE §1, 14C V22 and D106), in a
 * line or two: how many items a block wants, the icon rule, when to use the dark band. Shown in
 * the block dialog; a block the recipe says nothing about shows nothing.
 */
export const BLOCK_GUIDANCE: Readonly<Partial<Record<BlockType, string>>> = {
  HERO_SLIDER:
    'Three slides is right, eight at most. The first slide loads first, so give it the strongest photograph, and keep each headline to eight words.',
  CATEGORY_CIRCLES:
    'Pick four or eight categories, in the order they should be read: four fill a desktop row, two a phone’s. Keep the names showing.',
  FEATURED_COLLECTION: 'One collection, shown with its own banner and a "View all" link.',
  PRODUCT_GRID:
    'Show a collection or a category rather than hand-picked products; eight fill two rows. The storefront shows at most four columns.',
  PRODUCT_CAROUSEL:
    'Show a collection or a category, not hand-picked products, so the rail keeps itself current. Twelve is plenty.',
  BANNER_SPLIT: 'Exactly two panels, each with a 3 : 2 image and a headline.',
  COUNTDOWN_DEAL:
    'Only for a real, dated campaign. Write a headline that still makes sense without the countdown.',
  USP_STRIP:
    'Four items fill one row at every width. Give every item an icon, or none: icons show only when all of them have one.',
  RICH_TEXT:
    'Start with Heading 2, then Heading 3, never skipping a level: the page title is the page’s one main heading.',
  IMAGE_WITH_TEXT:
    'A 3 : 2 photograph and a headline of eight words or fewer. For the workshop story, type band-dark under Advanced › Style classes to set it on the dark espresso band: one per page, and the first one wins.',
  VIDEO_EMBED:
    'Only a real ClearWood film, from YouTube or Vimeo, with a 16 : 9 poster image and autoplay off. No film, no block.',
  TESTIMONIALS:
    'Three or six quotes: three fill a desktop row. Only quotes the owner can stand behind.',
  FAQ_ACCORDION: 'Six questions. Leave the list empty and it follows the FAQ library.',
  TRUST_BADGES: 'Three short promises, each a label and a caption. Icons are optional.',
  STORE_LOCATOR: 'Only confirmed, real stores.',
  NEWSLETTER_SIGNUP:
    'The storefront shows nothing for this block: there is no sign-up behind it yet. Leave it out.',
  LEAD_FORM_CTA:
    'Use a form key a form answers: home-interiors, bulk-order, become-a-partner or contract-work.',
  BRAND_STRIP: 'ClearWood is one brand: a row of one logo says nothing. Leave it out.',
  SPACER:
    'The storefront spaces blocks itself. Use a spacer only between two blocks with the same background.',
  CUSTOM_HTML:
    'Only for what no other block can do: scripts, styles and event handlers are removed when it is saved.',
};
