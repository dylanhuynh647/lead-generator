import { ProductProfile } from '../entities/product-profile.entity';

export type ProductFamily =
  | 'cleaning'
  | 'laundry'
  | 'electronics'
  | 'gaming'
  | 'casual_clothing'
  | 'professional_clothing'
  | 'footwear'
  | 'sports'
  | 'home_kitchen'
  | 'bedding'
  | 'office'
  | 'small_appliances'
  | 'healthcare'
  | 'beauty'
  | 'automotive'
  | 'food_beverage'
  | 'toys'
  | 'furniture'
  | 'pets'
  | 'farming'
  | 'industrial'
  | 'software'
  | 'services'
  | 'general';

type FamilyTuning = {
  required: RegExp;
  offCategory: RegExp;
};

export function detectProductFamily(value: string): ProductFamily {
  const lc = value.toLowerCase();
  if (/(laundry|laundary|landuary|detergent|fabric softener|dryer sheets?|stain remover|washing powder|laundromat|linen service)/i.test(lc)) return 'laundry';
  if (/(janitorial|cleaning|cleaner|sanitiz|detergent|disinfectant|mop|broom|trash bag|garbage bag|wipes?)/i.test(lc)) return 'cleaning';
  if (/(gaming|video game|console|controller|esports|arcade|pc gamer|gamepad)/i.test(lc)) return 'gaming';
  if (/(electronics?|headphones?|earbuds?|charger|cable|adapter|speaker|tablet|phone accessory|smartwatch|camera|led|battery|power bank)/i.test(lc)) return 'electronics';
  if (/\b(suit|blazer|dress shirt|button[- ]?down|button up|uniform|workwear|scrubs?|formalwear|formal wear|corporate apparel|professional clothing|chef coat|lab coat)\b/i.test(lc)) return 'professional_clothing';
  if (/\b(t-?shirt|tee|hoodie|sweater|sweatshirt|jogger|leggings|casual clothing|streetwear|apparel|clothing|garment|fashion)\b/i.test(lc)) return 'casual_clothing';
  if (/(footwear|shoe|shoes|boot|boots|sneaker|sneakers|sandal|slipper|cleat)/i.test(lc)) return 'footwear';
  if (/(sports?|fitness|gym|athletic|exercise|yoga|soccer|basketball|baseball|hockey|golf|outdoor recreation)/i.test(lc)) return 'sports';
  if (/(home kitchen|kitchen|cookware|bakeware|utensil|cutlery|knife set|dinnerware|drinkware|mug|pan|pot|storage container)/i.test(lc)) return 'home_kitchen';
  if (/(bedding|bed sheet|sheet set|pillow|comforter|duvet|mattress protector|blanket|quilt)/i.test(lc)) return 'bedding';
  if (/(furniture|chair|table|desk|sofa|couch|cabinet|shelving|stool|dresser|nightstand)/i.test(lc)) return 'furniture';
  if (/(office|stationery|desk|notebook|planner|printer paper|folder|filing|whiteboard|office supply)/i.test(lc)) return 'office';
  if (/(small appliance|appliance|blender|toaster|air fryer|kettle|coffee maker|microwave|vacuum|humidifier|fan|heater)/i.test(lc)) return 'small_appliances';
  if (/(healthcare|medical|clinic|hospital|patient|wellness|first aid|bandage|mask|gloves|mobility|diagnostic|scrubs?)/i.test(lc)) return 'healthcare';
  if (/(beauty|cosmetic|skincare|skin care|makeup|hair care|salon|spa|nail|fragrance|personal care)/i.test(lc)) return 'beauty';
  if (/(automotive|auto parts?|car care|vehicle|mechanic|garage|detailing|tire|motorcycle|fleet|obd|jump starter)/i.test(lc)) return 'automotive';
  if (/(food|beverage|drink|snack|coffee|tea|restaurant|grocery|candy|sauce|spice|ingredient|bakery|catering)/i.test(lc)) return 'food_beverage';
  if (/(toy|toys|game set|doll|plush|kids|children|puzzle|educational toy|action figure|building blocks)/i.test(lc)) return 'toys';
  if (/(salt\s*lick|lick\s*salt|animal\s*lick|mineral\s*(lick|block|salt)|salt\s*block|lick\s*block|feed\s*supplement|livestock\s*supplement|animal\s*feed|\bcattle\b|\bequine\b|\bhorse\b|\bgoat\b|\bsheep\b|deer\s*feed)/i.test(lc)) return 'farming';
  if (/(pet|pets|dog|cat|aquarium|leash|collar|pet food|litter|grooming|animal care)/i.test(lc)) return 'pets';
  if (/(farming|\bfarm\b|agricultur|garden center|greenhouse|livestock|irrigation|\btractor\b|seed|fertilizer|crop|barn)/i.test(lc)) return 'farming';
  if (/(hand tools?|power tools?|tool\s*(kit|kits|set|sets|box|boxes|chest|storage)|wrench|socket|ratchet|screwdriver|pliers|drill|saw|construction|contractor|jobsite|mechanic|automotive repair|hardware|mro|industrial supply|equipment)/i.test(lc)) return 'industrial';
  if (/(software|saas|platform|app|crm|ai|dashboard|automation|api|system|digital tool|workflow tool|analytics tool)/i.test(lc)) return 'software';
  if (/(service|consulting|agency|studio|firm|group|solutions?)/i.test(lc)) return 'services';
  return 'general';
}

export const PRODUCT_FAMILY_TUNING: Partial<Record<ProductFamily, FamilyTuning>> = {
  cleaning: {
    required: /clean|janitorial|sanit|disinfect|facility|facilities|mro|maintenance|housekeeping|building service|property operations|trash|wipes?|mop|broom/i,
    offCategory: /apparel|clothing|fashion|software|cybersecurity|security service|restaurant|grocery|beauty|salon|bank|finance/i,
  },
  laundry: {
    required: /laundry|laundromat|linen|detergent|wash and fold|coin laundry|housekeeping|property operations|fabric|stain remover/i,
    offCategory: /software|cybersecurity|security service|restaurant|grocery|beauty|salon|bank|finance|fashion|apparel/i,
  },
  electronics: {
    required: /electronics?|charger|cable|adapter|audio|speaker|device|battery|power bank|marketplace|retail|distributor|reseller/i,
    offCategory: /janitorial|cleaning|sanitation|restaurant|catering|clinic|medical|fashion|apparel|construction|landscaping/i,
  },
  gaming: {
    required: /gaming|video game|console|controller|esports|arcade|electronics?|marketplace|retail|distributor|reseller/i,
    offCategory: /janitorial|cleaning|sanitation|restaurant|clinic|medical|construction|industrial|beauty|salon/i,
  },
  casual_clothing: {
    required: /apparel|clothing|garment|fashion|shirt|shirts|t-?shirt|tee|hoodie|streetwear|textile|boutique|retail|retailer|shopify|e-?commerce|marketplace|wholesale|private label|distributor|merchandise|brand/i,
    offCategory: /janitorial|cleaning|sanitation|security service|cybersecurity|managed service|msp|it services?|facility maintenance|mro|restaurant|clinic|bank|finance/i,
  },
  professional_clothing: {
    required: /apparel|clothing|garment|shirt|shirts|dress shirts?|button[-\s]?down|formalwear|formal wear|businesswear|professionalwear|textile|retail|retailer|boutique|shopify|e-?commerce|marketplace|wholesale|private label|distributor|outfitter|menswear|womenswear/i,
    offCategory: /janitorial|cleaning|sanitation|cybersecurity|security service|guard services?|alarm|surveillance|managed service|msp|it services?|facility maintenance|mro|restaurant|bank|finance/i,
  },
  footwear: {
    required: /footwear|shoe|shoes|boot|sneaker|sandal|safety footwear|retail|distributor|reseller|dealer/i,
    offCategory: /software|cybersecurity|janitorial|cleaning|restaurant|clinic|bank|finance/i,
  },
  sports: {
    required: /sports|fitness|gym|athletic|outdoor|team|club|school|retail|distributor|equipment|training/i,
    offCategory: /software|cybersecurity|janitorial|cleaning|restaurant|clinic|bank|finance/i,
  },
  home_kitchen: {
    required: /home|kitchen|cookware|dinnerware|foodservice|restaurant|hospitality|retail|marketplace|distributor|housewares/i,
    offCategory: /software|cybersecurity|janitorial|clinic|medical|automotive|industrial|bank|finance/i,
  },
  bedding: {
    required: /bedding|bed|sheet|linen|hospitality|home|retail|institution|distributor|mattress|pillow/i,
    offCategory: /software|cybersecurity|restaurant|automotive|industrial|bank|finance/i,
  },
  office: {
    required: /office|stationery|corporate|education|procurement|distributor|retail|desk|paper|folder|filing/i,
    offCategory: /restaurant|foodservice|beauty|salon|automotive|farm|fashion/i,
  },
  small_appliances: {
    required: /appliance|electronics?|home|kitchen|hospitality|retail|marketplace|distributor|coffee maker|blender|toaster/i,
    offCategory: /janitorial|cleaning|clinic|medical|fashion|apparel|bank|finance/i,
  },
  healthcare: {
    required: /healthcare|clinic|medical|patient|hospital|wellness|institution|procurement|distributor|first aid|diagnostic/i,
    offCategory: /fashion|apparel|restaurant|foodservice|cybersecurity|bank|finance|automotive/i,
  },
  beauty: {
    required: /beauty|cosmetic|skincare|salon|spa|wellness|retail|marketplace|private label|distributor|nail|hair care/i,
    offCategory: /janitorial|cleaning|industrial|automotive|cybersecurity|bank|finance|restaurant/i,
  },
  automotive: {
    required: /automotive|mechanic|garage|fleet|vehicle|detailing|industrial|mro|dealer|distributor|auto parts?/i,
    offCategory: /fashion|apparel|restaurant|clinic|medical|beauty|salon|software|cybersecurity|bank|finance/i,
  },
  food_beverage: {
    required: /food|beverage|foodservice|restaurant|catering|grocery|cafe|hospitality|distributor|retail|bakery|snack/i,
    offCategory: /fashion|apparel|cybersecurity|software|automotive|industrial|clinic|medical|bank|finance/i,
  },
  toys: {
    required: /toy|toys|education|event|gift|retail|marketplace|distributor|kids|children|puzzle|game/i,
    offCategory: /janitorial|cleaning|automotive|industrial|bank|finance|clinic|medical/i,
  },
  furniture: {
    required: /furniture|home|office|hospitality|institution|retail|distributor|procurement|chair|table|desk|sofa/i,
    offCategory: /janitorial|cleaning|cybersecurity|restaurant|clinic|medical|bank|finance/i,
  },
  pets: {
    required: /pet|dog|cat|grooming|animal|retail|marketplace|distributor|farm|veterinary|aquarium/i,
    offCategory: /fashion|apparel|software|cybersecurity|restaurant|bank|finance|automotive/i,
  },
  farming: {
    required: /farm|agricultur|livestock|greenhouse|garden|equipment|dealer|distributor|seed|fertilizer|crop/i,
    offCategory: /fashion|apparel|software|cybersecurity|restaurant|clinic|medical|bank|finance/i,
  },
  industrial: {
    required: /tool|hardware|industrial|mro|contractor|construction|mechanic|automotive|equipment|dealer|distributor|supply|import|export/i,
    offCategory: /healthcare|clinic|medical|patient|foodservice|restaurant|catering|grocery|gift|lifestyle|fashion|apparel|clothing|school|campus|education|bank|finance/i,
  },
  software: {
    required: /software|saas|platform|managed service|systems integrator|agency|consulting|reseller|procurement|implementation|technology/i,
    offCategory: /foodservice|apparel|clothing|gift|construction|contractor|mechanic|hardware|janitorial|cleaning/i,
  },
  services: {
    required: /service|agency|consulting|corporate|procurement|reseller|outsourcing|operations/i,
    offCategory: /wholesale product|retail product|foodservice|apparel|industrial distributor/i,
  },
};

export function productFamilyFromProfile(profile: ProductProfile | null): ProductFamily {
  if (!profile) return 'general';
  return detectProductFamily(
    [
      profile.productName,
      profile.productCategory ?? '',
      profile.description ?? '',
      ...(profile.fitKeywords ?? []),
      ...(profile.targetIndustries ?? []),
    ].join(' '),
  );
}
