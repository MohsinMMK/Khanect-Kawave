import {
  BirthdayCakeIcon,
  Bread01Icon,
  BubbleTeaIcon,
  CakeSliceIcon,
  ChickenThighsIcon,
  Coffee01Icon,
  CookieIcon,
  CroissantIcon,
  DonutIcon,
  DrinkIcon,
  EggFriedIcon,
  FireIcon,
  FishFoodIcon,
  Folder01Icon,
  FrenchFriesIcon,
  GiftIcon,
  Hamburger01Icon,
  IceCreamConeIcon,
  IceCubesIcon,
  Leaf01Icon,
  MilkCartonIcon,
  NoodlesIcon,
  OrangeIcon,
  Pizza01Icon,
  RiceBowl01Icon,
  SandwichIcon,
  SoftDrink01Icon,
  SpoonAndForkIcon,
  StarIcon,
  SteakIcon,
  SushiIcon,
  TeaIcon,
} from "@hugeicons/core-free-icons"

import type { CategoryColour } from "@/lib/types"
import {
  CUSTOM_OPTION_COLORS,
  CUSTOM_OPTION_COLOR_NAMES,
} from "@/lib/custom-properties"

type IconSvg = typeof Coffee01Icon

/**
 * The icons a menu section may show (owner decision D5). The server keeps
 * only the name, so a name here must never change once shops use it.
 */
export const MENU_SECTION_ICONS = [
  { name: "coffee", label: "Coffee", icon: Coffee01Icon },
  { name: "tea", label: "Tea", icon: TeaIcon },
  { name: "bubble-tea", label: "Bubble tea", icon: BubbleTeaIcon },
  { name: "drink", label: "Cold drink", icon: DrinkIcon },
  { name: "soft-drink", label: "Soft drink", icon: SoftDrink01Icon },
  { name: "juice", label: "Juice", icon: OrangeIcon },
  { name: "milk", label: "Milk", icon: MilkCartonIcon },
  { name: "ice", label: "Iced", icon: IceCubesIcon },
  { name: "egg-fried", label: "Breakfast", icon: EggFriedIcon },
  { name: "croissant", label: "Pastry", icon: CroissantIcon },
  { name: "bread", label: "Bread", icon: Bread01Icon },
  { name: "sandwich", label: "Sandwich", icon: SandwichIcon },
  { name: "burger", label: "Burger", icon: Hamburger01Icon },
  { name: "pizza", label: "Pizza", icon: Pizza01Icon },
  { name: "fries", label: "Sides", icon: FrenchFriesIcon },
  { name: "chicken", label: "Chicken", icon: ChickenThighsIcon },
  { name: "steak", label: "Grill", icon: SteakIcon },
  { name: "fish", label: "Fish", icon: FishFoodIcon },
  { name: "sushi", label: "Sushi", icon: SushiIcon },
  { name: "noodles", label: "Noodles", icon: NoodlesIcon },
  { name: "rice", label: "Rice", icon: RiceBowl01Icon },
  { name: "salad", label: "Salad", icon: Leaf01Icon },
  { name: "cake-slice", label: "Cake", icon: CakeSliceIcon },
  { name: "birthday-cake", label: "Whole cake", icon: BirthdayCakeIcon },
  { name: "cookie", label: "Cookies", icon: CookieIcon },
  { name: "donut", label: "Doughnuts", icon: DonutIcon },
  { name: "ice-cream", label: "Ice cream", icon: IceCreamConeIcon },
  { name: "meal", label: "Meals", icon: SpoonAndForkIcon },
  { name: "hot", label: "Specials", icon: FireIcon },
  { name: "star", label: "Favourites", icon: StarIcon },
  { name: "gift", label: "Gifts", icon: GiftIcon },
] as const satisfies readonly { name: string; label: string; icon: IconSvg }[]

/** The icon for a saved name; a plain folder for none or an unknown one. */
export function menuSectionIcon(name: string | null | undefined): IconSvg {
  return (
    MENU_SECTION_ICONS.find((entry) => entry.name === name)?.icon ??
    Folder01Icon
  )
}

export const MENU_SECTION_COLOURS: readonly CategoryColour[] =
  CUSTOM_OPTION_COLORS

export const MENU_SECTION_COLOUR_NAMES: Record<CategoryColour, string> =
  CUSTOM_OPTION_COLOR_NAMES
