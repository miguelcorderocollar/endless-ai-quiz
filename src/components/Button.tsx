import Link from "next/link";
import type { ButtonHTMLAttributes, ComponentProps } from "react";

/**
 * The filled signal look: the primary button, a right answer, a picked
 * category. Kept as one string so the brand fill is written once (#178).
 */
export const SIGNAL_FILL = "border-signal bg-signal text-ink";

const VARIANTS = {
  /** The one action a screen leads with. */
  primary: `label inline-flex cursor-pointer items-center justify-center gap-2 border ${SIGNAL_FILL} transition-colors hover:border-paper hover:bg-paper`,
  /** A quiet text action beside or instead of it. */
  secondary: "label hit cursor-pointer text-muted transition-colors hover:text-signal",
} as const;

/**
 * Primary box: `lg` stands alone on a screen, `md` sits in a row with text.
 * Both are at least a touch target tall (#148); a secondary action is text
 * with a 44 px touch area around it (`hit`).
 */
const SIZES = { lg: "min-h-12 px-6", md: "min-h-target px-5" } as const;

type Look = {
  variant?: keyof typeof VARIANTS;
  /** Primary only; a secondary action has no box. */
  size?: keyof typeof SIZES;
  /** Placement only (margins, width, shrink), never a colour. */
  className?: string;
};

function lookClass({ variant = "primary", size = "lg", className }: Look): string {
  return [VARIANTS[variant], variant === "primary" ? SIZES[size] : null, className]
    .filter(Boolean)
    .join(" ");
}

export function Button({
  variant,
  size,
  className,
  ...rest
}: Look & ButtonHTMLAttributes<HTMLButtonElement> & { ref?: React.Ref<HTMLButtonElement> }) {
  return <button type="button" {...rest} className={lookClass({ variant, size, className })} />;
}

export function ButtonLink({
  variant,
  size,
  className,
  ...rest
}: Look & ComponentProps<typeof Link>) {
  return <Link {...rest} className={lookClass({ variant, size, className })} />;
}
