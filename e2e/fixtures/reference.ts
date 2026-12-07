import { pick, rupees } from './kit';

/**
 * The entities several screens share, defined once so an order, a cart and the product list name
 * the same sofa and the same customer. Domain fixture files build their DTOs from these.
 */

export interface CustomerRef {
  id: string;
  name: string;
  email: string;
  phone: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  stateCode: string;
  pincode: string;
}

const PEOPLE: [string, string][] = [
  ['Aarav Mehta', 'aarav.mehta'],
  ['Priya Raghavan', 'priya.raghavan'],
  ['Kiran Shah', 'kiran.shah'],
  ['Ananya Iyer', 'ananya.iyer'],
  ['Rohan Kulkarni', 'rohan.kulkarni'],
  ['Sneha Reddy', 'sneha.reddy'],
  ['Vikram Singh Rathore', 'vikram.rathore'],
  ['Fatima Sheikh', 'fatima.sheikh'],
  ['Arjun Nair', 'arjun.nair'],
  ['Meenakshi Sundaram', 'meenakshi.sundaram'],
  ['Gurpreet Kaur', 'gurpreet.kaur'],
  ['Debashish Chatterjee', 'debashish.chatterjee'],
  ['Lakshmi Narayanan', 'lakshmi.narayanan'],
  ['Neha Agarwal', 'neha.agarwal'],
  ['Siddharth Menon', 'siddharth.menon'],
  ['Pooja Deshpande', 'pooja.deshpande'],
  ['Imran Qureshi', 'imran.qureshi'],
  ['Kavya Hegde', 'kavya.hegde'],
  ['Rahul Verma', 'rahul.verma'],
  ['Shalini Mukherjee', 'shalini.mukherjee'],
  ['Harish Babu', 'harish.babu'],
  ['Divya Pillai', 'divya.pillai'],
  ['Manish Tiwari', 'manish.tiwari'],
  ['Ayesha Khan', 'ayesha.khan'],
  ['Suresh Gowda', 'suresh.gowda'],
  ['Nandini Joshi', 'nandini.joshi'],
  ['Abhishek Banerjee', 'abhishek.banerjee'],
  ['Ritu Malhotra', 'ritu.malhotra'],
  ['Venkatesh Prasad Ramachandran', 'venkatesh.ramachandran'],
  ['Zoya Mirza', 'zoya.mirza'],
  ['Tenzin Norbu', 'tenzin.norbu'],
  ['Jasleen Kaur Gill', 'jasleen.gill'],
  ['Mohammed Irfan', 'mohammed.irfan'],
  ['Sangeeta Patil', 'sangeeta.patil'],
  ['Arvind Swaminathan', 'arvind.swaminathan'],
  ['Bhavna Trivedi', 'bhavna.trivedi'],
];

const PLACES: [string, string | null, string, string, string, string][] = [
  [
    'Flat 402, Prestige Shantiniketan',
    'Whitefield Main Road',
    'Bengaluru',
    'Karnataka',
    'KA',
    '560066',
  ],
  ['12, Carter Road', 'Bandra West', 'Mumbai', 'Maharashtra', 'MH', '400050'],
  ['C-14, Defence Colony', null, 'New Delhi', 'Delhi', 'DL', '110024'],
  ['7/3, Besant Nagar 3rd Avenue', null, 'Chennai', 'Tamil Nadu', 'TN', '600090'],
  ['Plot 22, Road No. 10', 'Banjara Hills', 'Hyderabad', 'Telangana', 'TG', '500034'],
  ['B-1103, Amanora Gateway Towers', 'Hadapsar', 'Pune', 'Maharashtra', 'MH', '411028'],
  ['45/1, Ballygunge Circular Road', null, 'Kolkata', 'West Bengal', 'WB', '700019'],
  ['18, Sindhu Bhavan Marg', 'Bodakdev', 'Ahmedabad', 'Gujarat', 'GJ', '380054'],
  ['D-56, Malviya Nagar', null, 'Jaipur', 'Rajasthan', 'RJ', '302017'],
  ['Villa 9, Kakkanad Greens', 'Infopark Road', 'Kochi', 'Kerala', 'KL', '682030'],
  ['3/112, Vibhuti Khand', 'Gomti Nagar', 'Lucknow', 'Uttar Pradesh', 'UP', '226010'],
  ['House 1027, Sector 21-B', null, 'Chandigarh', 'Chandigarh', 'CH', '160022'],
  ['204, Scheme No. 54', 'Vijay Nagar', 'Indore', 'Madhya Pradesh', 'MP', '452010'],
  ['Plot 7, Saheed Nagar', null, 'Bhubaneswar', 'Odisha', 'OR', '751007'],
  ['Lane 4, Zoo Road Tiniali', null, 'Guwahati', 'Assam', 'AS', '781024'],
  ['1880, Vijayanagar 2nd Stage', null, 'Mysuru', 'Karnataka', 'KA', '570017'],
];

export const CUSTOMERS: CustomerRef[] = PEOPLE.map(([name, handle], index) => {
  const [line1, line2, city, state, stateCode, pincode] = pick(PLACES, index);
  return {
    id: `cus_${index + 1}`,
    name,
    email: `${handle}@example.in`,
    phone: `9${String(800_000_000 + index * 7_654_321).slice(0, 9)}`,
    line1,
    line2,
    city,
    state,
    stateCode,
    pincode,
  };
});

export interface AdminRef {
  id: string;
  name: string;
  email: string;
  roleCode: string;
  roleName: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'DISABLED';
}

/** adm_1 is the signed-in Super Admin of the fake (Priya Sharma, priya@clearwood.test). */
export const ADMINS: AdminRef[] = [
  {
    id: 'adm_1',
    name: 'Priya Sharma',
    email: 'priya@clearwood.test',
    roleCode: 'SUPER_ADMIN',
    roleName: 'Super Admin',
    status: 'ACTIVE',
  },
  {
    id: 'adm_2',
    name: 'Rahul Khanna',
    email: 'rahul.khanna@clearwood.test',
    roleCode: 'ADMIN',
    roleName: 'Admin',
    status: 'ACTIVE',
  },
  {
    id: 'adm_3',
    name: 'Anjali Deshmukh',
    email: 'anjali.deshmukh@clearwood.test',
    roleCode: 'CATALOG_MANAGER',
    roleName: 'Catalog Manager',
    status: 'ACTIVE',
  },
  {
    id: 'adm_4',
    name: 'Farhan Siddiqui',
    email: 'farhan.siddiqui@clearwood.test',
    roleCode: 'ORDER_MANAGER',
    roleName: 'Order Manager',
    status: 'ACTIVE',
  },
  {
    id: 'adm_5',
    name: 'Kavitha Rao',
    email: 'kavitha.rao@clearwood.test',
    roleCode: 'CONTENT_MANAGER',
    roleName: 'Content Manager',
    status: 'ACTIVE',
  },
  {
    id: 'adm_6',
    name: 'Sunil Yadav',
    email: 'sunil.yadav@clearwood.test',
    roleCode: 'ORDER_MANAGER',
    roleName: 'Order Manager',
    status: 'SUSPENDED',
  },
  {
    id: 'adm_7',
    name: 'Neeraj Gupta',
    email: 'neeraj.gupta@clearwood.test',
    roleCode: 'CATALOG_MANAGER',
    roleName: 'Catalog Manager',
    status: 'DISABLED',
  },
  {
    id: 'adm_8',
    name: 'Meera Iyer',
    email: 'meera.iyer@clearwood.test',
    roleCode: 'AUDITOR',
    roleName: 'Auditor',
    status: 'ACTIVE',
  },
];

export interface CategoryRef {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  isActive: boolean;
}

export const CATEGORIES: CategoryRef[] = [
  { id: 'cat_living', name: 'Living room', slug: 'living-room', parentId: null, isActive: true },
  { id: 'cat_sofas', name: 'Sofas', slug: 'sofas', parentId: 'cat_living', isActive: true },
  {
    id: 'cat_coffee',
    name: 'Coffee tables',
    slug: 'coffee-tables',
    parentId: 'cat_living',
    isActive: true,
  },
  { id: 'cat_tv', name: 'TV units', slug: 'tv-units', parentId: 'cat_living', isActive: true },
  {
    id: 'cat_accent',
    name: 'Accent chairs',
    slug: 'accent-chairs',
    parentId: 'cat_living',
    isActive: true,
  },
  { id: 'cat_bedroom', name: 'Bedroom', slug: 'bedroom', parentId: null, isActive: true },
  { id: 'cat_beds', name: 'Beds', slug: 'beds', parentId: 'cat_bedroom', isActive: true },
  {
    id: 'cat_wardrobes',
    name: 'Wardrobes',
    slug: 'wardrobes',
    parentId: 'cat_bedroom',
    isActive: true,
  },
  {
    id: 'cat_bedside',
    name: 'Bedside tables',
    slug: 'bedside-tables',
    parentId: 'cat_bedroom',
    isActive: true,
  },
  { id: 'cat_dining', name: 'Dining', slug: 'dining', parentId: null, isActive: true },
  {
    id: 'cat_dining_tables',
    name: 'Dining tables',
    slug: 'dining-tables',
    parentId: 'cat_dining',
    isActive: true,
  },
  {
    id: 'cat_dining_chairs',
    name: 'Dining chairs',
    slug: 'dining-chairs',
    parentId: 'cat_dining',
    isActive: true,
  },
  {
    id: 'cat_bar',
    name: 'Bar cabinets',
    slug: 'bar-cabinets',
    parentId: 'cat_dining',
    isActive: false,
  },
  { id: 'cat_study', name: 'Study', slug: 'study', parentId: null, isActive: true },
  {
    id: 'cat_desks',
    name: 'Study desks',
    slug: 'study-desks',
    parentId: 'cat_study',
    isActive: true,
  },
  {
    id: 'cat_bookshelves',
    name: 'Bookshelves',
    slug: 'bookshelves',
    parentId: 'cat_study',
    isActive: true,
  },
  { id: 'cat_outdoor', name: 'Outdoor', slug: 'outdoor', parentId: null, isActive: true },
  {
    id: 'cat_swings',
    name: 'Swing chairs',
    slug: 'swing-chairs',
    parentId: 'cat_outdoor',
    isActive: true,
  },
  { id: 'cat_decor', name: 'Decor', slug: 'decor', parentId: null, isActive: true },
  { id: 'cat_mirrors', name: 'Mirrors', slug: 'mirrors', parentId: 'cat_decor', isActive: true },
  { id: 'cat_lamps', name: 'Lamps', slug: 'lamps', parentId: 'cat_decor', isActive: true },
  {
    id: 'cat_care',
    name: 'Care and accessories',
    slug: 'care-and-accessories',
    parentId: null,
    isActive: true,
  },
];

export interface BrandRef {
  id: string;
  name: string;
  slug: string;
}

export const BRANDS: BrandRef[] = [
  { id: 'brd_clearwood', name: 'ClearWood Studio', slug: 'clearwood-studio' },
  { id: 'brd_jodhpur', name: 'Jodhpur Heritage Works', slug: 'jodhpur-heritage-works' },
  { id: 'brd_saharanpur', name: 'Saharanpur Carvers Guild', slug: 'saharanpur-carvers-guild' },
  { id: 'brd_kerala', name: 'Kerala Rosewood Co.', slug: 'kerala-rosewood-co' },
  { id: 'brd_channapatna', name: 'Channapatna Crafts', slug: 'channapatna-crafts' },
  { id: 'brd_urban', name: 'Urban Ladder Works', slug: 'urban-ladder-works' },
];

export interface ProductRef {
  id: string;
  sku: string;
  name: string;
  slug: string;
  categoryId: string;
  brandId: string;
  /** Selling price in paise. */
  pricePaise: number;
  /** Struck-through price in paise, when the product shows a saving. */
  mrpPaise: number | null;
  /** 0–5: LIVE, LIVE, LIVE, DRAFT, SCHEDULED, ARCHIVED (domain files map it to their statuses). */
  stage: number;
  stock: number;
  image: string;
}

const TYPES: [string, string, string, number, number][] = [
  ['Three-Seater Sofa', 'SOF', 'cat_sofas', 45_000, 1_20_000],
  ['L-Shaped Sectional Sofa', 'SEC', 'cat_sofas', 85_000, 2_40_000],
  ['Coffee Table', 'COF', 'cat_coffee', 12_000, 38_000],
  ['TV Unit with Drawers', 'TVU', 'cat_tv', 18_000, 55_000],
  ['Accent Armchair', 'ARM', 'cat_accent', 15_000, 42_000],
  ['King Bed with Hydraulic Storage', 'KBD', 'cat_beds', 58_000, 1_45_000],
  ['Queen Bed', 'QBD', 'cat_beds', 38_000, 90_000],
  ['Three-Door Wardrobe', 'WRD', 'cat_wardrobes', 62_000, 1_60_000],
  ['Bedside Table', 'BST', 'cat_bedside', 6_500, 18_000],
  ['Six-Seater Dining Table', 'DIN', 'cat_dining_tables', 52_000, 1_35_000],
  ['Dining Chair (Set of Two)', 'DCH', 'cat_dining_chairs', 14_000, 32_000],
  ['Study Desk', 'DSK', 'cat_desks', 14_000, 36_000],
  ['Five-Shelf Bookshelf', 'BKS', 'cat_bookshelves', 16_000, 44_000],
  ['Swing Chair with Stand', 'SWG', 'cat_swings', 22_000, 48_000],
  ['Wall Mirror', 'MIR', 'cat_mirrors', 4_500, 16_000],
  ['Floor Lamp', 'LMP', 'cat_lamps', 3_200, 12_500],
];
const LINES = [
  'Aranya',
  'Kaveri',
  'Nilgiri',
  'Vihaan',
  'Meher',
  'Saanjh',
  'Trikon',
  'Amber',
  'Ishaan',
  'Tanvi',
  'Rewa',
  'Chandni',
];
const WOODS: [string, string][] = [
  ['Sheesham', 'SHS'],
  ['Teak', 'TEK'],
  ['Mango Wood', 'MNG'],
  ['Acacia', 'ACA'],
  ['Rosewood', 'RSW'],
];
const LONG_SUFFIXES = [
  ' with Hand-Carved Armrests and Honey Oak Finish',
  ' with Brass Inlay, Soft-Close Drawers and Walnut Matte Finish',
];

const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const GENERATED: ProductRef[] = Array.from({ length: 62 }, (_, index) => {
  const [type, typeCode, categoryId, min, max] = pick(TYPES, index);
  const line = pick(LINES, index * 5 + 1);
  const [wood, woodCode] = pick(WOODS, index * 3);
  const long = index % 9 === 4 ? pick(LONG_SUFFIXES, index) : '';
  const name = `${line} ${wood} ${type}${long}`;
  const price = Math.floor((min + ((index * 7_919) % (max - min))) / 1_000) * 1_000 - 1;
  const sku =
    index % 11 === 6
      ? `CW-${typeCode}-${line.toUpperCase()}-${woodCode}-HANDCARVED-${2026 + (index % 2)}-${String(index + 1).padStart(3, '0')}`
      : `CW-${typeCode}-${line.slice(0, 3).toUpperCase()}-${woodCode}-${String(index + 1).padStart(3, '0')}`;
  return {
    id: `prd_${index + 1}`,
    sku,
    name,
    slug: slugify(`${line} ${wood} ${type}`) + (index > 30 ? `-${index + 1}` : ''),
    categoryId,
    brandId: pick(BRANDS, index * 7).id,
    pricePaise: rupees(price),
    mrpPaise: index % 3 === 0 ? rupees(Math.round((price * 1.18) / 100) * 100 - 1) : null,
    stage: index % 6,
    stock: index % 10 === 3 ? 0 : index % 10 === 7 ? 2 : 4 + ((index * 13) % 37),
    image: `product-${index + 1}`,
  };
});

/** The cheapest and the dearest things the shop sells (₹99 and ₹12,34,567). */
export const PRODUCTS: ProductRef[] = [
  ...GENERATED,
  {
    id: 'prd_63',
    sku: 'CW-CARE-POLISH-200ML',
    name: 'Wood Polish and Care Kit (200 ml)',
    slug: 'wood-polish-and-care-kit-200-ml',
    categoryId: 'cat_care',
    brandId: 'brd_clearwood',
    pricePaise: rupees(99),
    mrpPaise: rupees(149),
    stage: 0,
    stock: 240,
    image: 'product-63',
  },
  {
    id: 'prd_64',
    sku: 'CW-DIN-MAHARAJA-SHEESHAM-12S-CARVED-GLASSTOP-2026-LTD',
    name: 'Maharaja Hand-Carved Sheesham Twelve-Seater Dining Set with Upholstered Chairs and Bevelled Glass Top',
    slug: 'maharaja-hand-carved-sheesham-twelve-seater-dining-set',
    categoryId: 'cat_dining_tables',
    brandId: 'brd_jodhpur',
    pricePaise: rupees(12_34_567),
    mrpPaise: null,
    stage: 0,
    stock: 1,
    image: 'product-64',
  },
];

export const productById = (id: string) => PRODUCTS.find((product) => product.id === id);
export const customerById = (id: string) => CUSTOMERS.find((customer) => customer.id === id);
export const categoryById = (id: string) => CATEGORIES.find((category) => category.id === id);
