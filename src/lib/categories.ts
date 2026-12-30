import {
  Baby, Banknote, Bike, BookOpen, Brush, Bus, Car, Clapperboard, Droplets, Dumbbell, Flame, Fuel, Gamepad2, Gift, HeartPulse, Hotel, House, Landmark,
  Lamp, type LucideIcon, Music, PawPrint, ParkingCircle, Plane, Receipt, Shirt, ShieldCheck, ShoppingCart, Sofa, Ticket, Trash2, Tv, UtensilsCrossed, Wifi, Wine, Wrench, Zap, CarTaxiFront,
} from 'lucide-react'

export interface Category { id: string; label: string; section: string; icon: LucideIcon; words: string }
const c = (section: string, id: string, label: string, icon: LucideIcon, words = ''): Category => ({ id, label, section, icon, words })

export const CATEGORIES: Category[] = [
  c('General', 'general', 'General', Receipt),
  c('Food and drink', 'dining', 'Dining out', UtensilsCrossed, 'dinner supper lunch breakfast brunch restaurant cafe coffee pizza sushi burger food mcdonalds kfc bakery kebab snack trattoria pizzeria osteria bistro tavern steakhouse diner grill'),
  c('Food and drink', 'groceries', 'Groceries', ShoppingCart, 'groceries grocery supermarket market carrefour lidl aldi walmart tesco costco'),
  c('Food and drink', 'liquor', 'Drinks', Wine, 'beer wine bar pub drinks cocktails whiskey vodka alcohol liquor'),
  c('Entertainment', 'entertainment', 'Entertainment', Ticket, 'ticket tickets concert museum party club event theatre theater festival tour'),
  c('Entertainment', 'games', 'Games', Gamepad2, 'game games steam playstation xbox nintendo bowling'),
  c('Entertainment', 'movies', 'Movies', Clapperboard, 'movie movies cinema film netflix hbo'),
  c('Entertainment', 'music', 'Music', Music, 'spotify music'),
  c('Entertainment', 'sports', 'Sports', Dumbbell, 'gym football tennis padel ski skiing sport sports fitness yoga'),
  c('Transport', 'taxi', 'Taxi', CarTaxiFront, 'taxi uber lyft bolt cab yandex gg'),
  c('Transport', 'car', 'Car', Car, 'car rental toll carwash'),
  c('Transport', 'fuel', 'Fuel', Fuel, 'fuel petrol gasoline diesel'),
  c('Transport', 'parking', 'Parking', ParkingCircle, 'parking'),
  c('Transport', 'transit', 'Bus and train', Bus, 'bus train metro subway tram railway'),
  c('Transport', 'plane', 'Flights', Plane, 'flight flights plane airline airport wizz ryanair luggage'),
  c('Transport', 'hotel', 'Accommodation', Hotel, 'hotel airbnb hostel booking accommodation apartment'),
  c('Transport', 'bicycle', 'Bike and scooter', Bike, 'bike bicycle scooter'),
  c('Home', 'rent', 'Rent', House, 'rent'),
  c('Home', 'mortgage', 'Mortgage', Landmark, 'mortgage loan'),
  c('Home', 'household', 'Household supplies', Lamp, 'household ikea detergent toilet'),
  c('Home', 'furniture', 'Furniture', Sofa, 'furniture sofa table chair bed mattress'),
  c('Home', 'electronics', 'Electronics', Tv, 'electronics tv laptop phone charger computer'),
  c('Home', 'maintenance', 'Repairs', Wrench, 'repair repairs plumber maintenance electrician'),
  c('Home', 'pets', 'Pets', PawPrint, 'pet pets cat dog vet'),
  c('Bills', 'electricity', 'Electricity', Zap, 'electricity electric power'),
  c('Bills', 'heat', 'Gas and heating', Flame, 'gas heating heat'),
  c('Bills', 'water', 'Water', Droplets, 'water'),
  c('Bills', 'internet', 'Internet and phone', Wifi, 'internet wifi mobile phone sim'),
  c('Bills', 'trash', 'Trash', Trash2, 'trash garbage'),
  c('Bills', 'cleaning', 'Cleaning', Brush, 'cleaning cleaner laundry'),
  c('Life', 'clothing', 'Clothing', Shirt, 'clothes clothing shoes shirt zara'),
  c('Life', 'gifts', 'Gifts', Gift, 'gift gifts present birthday flowers'),
  c('Life', 'medical', 'Health', HeartPulse, 'doctor pharmacy medicine dentist hospital medical'),
  c('Life', 'insurance', 'Insurance', ShieldCheck, 'insurance'),
  c('Life', 'education', 'Education', BookOpen, 'school course books book tuition university'),
  c('Life', 'childcare', 'Children', Baby, 'kids baby diapers kindergarten childcare toys'),
  c('Life', 'taxes', 'Taxes and fees', Banknote, 'tax taxes fee fine visa'),
]
/** Fixed order and colour for each section, so a colour always means the same thing. Checked for colour blindness in this order. */
export const SECTIONS = [['Home', 'home'], ['Food and drink', 'food'], ['Transport', 'transport'], ['Bills', 'bills'], ['Entertainment', 'fun'], ['Life', 'life'], ['General', 'general']]
  .map(([name, key]) => ({ name, color: `var(--s-${key})` }))
const colors = new Map(SECTIONS.map(s => [s.name, s.color]))
export const sectionColor = (section: string) => colors.get(section)!

const byId = new Map(CATEGORIES.map(x => [x.id, x]))
export const category = (id: string) => byId.get(id) ?? CATEGORIES[0]

const byWord = new Map(CATEGORIES.flatMap(x => x.words.split(' ').filter(Boolean).reverse().map(w => [w, x.id] as const)))
/** Guesses a category from the description. */
export function guessCategory(description: string): string {
  for (const w of description.toLowerCase().split(/[^\p{L}\d]+/u)) { const hit = byWord.get(w); if (hit) return hit }
  return 'general'
}
