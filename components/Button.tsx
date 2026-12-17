import Link from "next/link";
import type { ComponentProps } from "react";

type Variant = "utama" | "sekunder";
const cls = (variant: Variant, className?: string) =>
  ["btn", variant === "sekunder" && "btn2", className].filter(Boolean).join(" ");

// Tombol pil. Dengan href menjadi tautan (desain memakai tombol sebagai tautan antarhalaman).
export default function Button({ variant = "utama", className, ...props }: ComponentProps<"button"> & { variant?: Variant }) {
  return <button type="button" className={cls(variant, className)} {...props} />;
}

export function ButtonLink({ variant = "utama", className, ...props }: ComponentProps<typeof Link> & { variant?: Variant }) {
  return <Link className={cls(variant, className)} {...props} />;
}
