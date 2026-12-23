import {
  ArrowLeftRight, Baby, Banknote, BookOpen, BusFront, Car, CircleDashed, Clapperboard, Coffee, Dices, Dumbbell, Gift, HandCoins, HeartPulse, House,
  Landmark, PawPrint, Percent, Plane, Repeat2, Shapes, Shield, Shirt, ShoppingBag, ShoppingBasket, Smartphone, TrendingUp, Utensils, Wallet, Zap, type LucideIcon,
} from "lucide-react";
import type { CSSProperties } from "react";
import { categorySlug, categoryStyle, type CategoryIcon } from "@/lib/category-style";
import { cn } from "@/lib/utils";

const ICONS: Record<CategoryIcon, LucideIcon> = {
  groceries: ShoppingBasket, dining: Utensils, coffee: Coffee, home: House, utilities: Zap, phone: Smartphone, transport: BusFront, car: Car, travel: Plane,
  health: HeartPulse, sport: Dumbbell, shopping: ShoppingBag, clothes: Shirt, subscriptions: Repeat2, entertainment: Clapperboard, insurance: Shield, fees: Percent,
  income: Banknote, investments: TrendingUp, transfer: ArrowLeftRight, education: BookOpen, gifts: Gift, pets: PawPrint, family: Baby, taxes: Landmark,
  loan: HandCoins, cash: Wallet, bet: Dices, other: Shapes, none: CircleDashed,
};

export const hue = (name: string | null | undefined) => ({ "--hue": name ? `var(--cat-${categorySlug(name)}, ${categoryStyle(name).hue})` : categoryStyle(name).hue }) as CSSProperties;

export function CategoryTile({ name, className }: { name: string | null | undefined; className?: string }) {
  const Icon = ICONS[categoryStyle(name).icon];
  return <span aria-hidden="true" data-part="tile" style={hue(name)} className={cn("grid size-8 shrink-0 place-items-center rounded-[9px]", name ? "hue-tile hue-text" : "border border-dashed border-input text-muted-foreground", className)}><Icon className="size-4" strokeWidth={2} /></span>;
}

export function CategoryDot({ name, className }: { name: string | null | undefined; className?: string }) {
  return <span aria-hidden="true" style={hue(name)} className={cn("inline-block size-2 shrink-0 rounded-full", name ? "hue-fill" : "bg-input", className)} />;
}
