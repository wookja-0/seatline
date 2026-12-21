import { cva, type VariantProps } from "class-variance-authority";
import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/lib/cn";
import { Spinner } from "./spinner";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 font-bold transition-colors whitespace-nowrap disabled:bg-fill disabled:text-ink-muted disabled:border-transparent disabled:cursor-not-allowed",
  {
    variants: {
      variant: {
        primary: "bg-brand text-white hover:bg-brand-strong",
        dark: "bg-ink text-white hover:bg-ink/90",
        outline: "bg-white border border-line-strong text-ink hover:bg-fill",
        outlineDanger: "bg-white border border-line-strong text-brand-strong hover:bg-brand-soft",
        ghost: "text-ink-muted hover:bg-fill",
      },
      size: {
        lg: "h-14 px-6 rounded-btn-lg text-[17px]",
        md: "h-[52px] px-6 rounded-btn-lg text-base",
        base: "h-12 px-5 rounded-btn text-[15px]",
        sm: "h-10 px-3.5 rounded-btn-sm text-sm",
      },
    },
    defaultVariants: { variant: "primary", size: "base" },
  },
);

type Props = ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants> & {
    href?: string;
    loading?: boolean;
    icon?: ReactNode;
    ref?: Ref<HTMLButtonElement>;
  };

export function Button({ variant, size, href, loading, icon, className, children, disabled, ref, ...rest }: Props) {
  const cls = cn(buttonVariants({ variant, size }), className);
  if (href) {
    return (
      <Link href={href} className={cls} data-testid={rest["data-testid" as keyof typeof rest] as string | undefined}>
        {children}
        {icon}
      </Link>
    );
  }
  return (
    <button
      ref={ref}
      type="button"
      className={cls}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && <Spinner />}
      {children}
      {icon}
    </button>
  );
}
