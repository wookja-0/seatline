import type { InputHTMLAttributes, ReactNode } from "react";

export function Checkbox({ label, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  return (
    <label className="min-h-11 flex items-center gap-3 text-[15px] font-bold cursor-pointer">
      <input type="checkbox" className="size-5 accent-brand" {...rest} />
      {label}
    </label>
  );
}
