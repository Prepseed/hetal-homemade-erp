"use client";

import { forwardRef } from "react";
import { Input, type InputProps } from "./Input";

/** Digits only, ten at most. A pasted `+91 98765 43210` or `098765 43210` loses its prefix, not its last digits. */
export function mobileDigits(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits.slice(0, 10);
}

type Props = Omit<InputProps, "value" | "onChange" | "type" | "inputMode" | "maxLength"> & {
  value: string;
  onChange: (digits: string) => void;
};

/** The one field for a mobile number, wherever it is typed. */
export const PhoneInput = forwardRef<HTMLInputElement, Props>(function PhoneInput({ value, onChange, placeholder = "10-digit mobile", ...rest }, ref) {
  return <Input ref={ref} {...rest} type="tel" inputMode="numeric" autoComplete="off" placeholder={placeholder} value={value} onChange={(e) => onChange(mobileDigits(e.target.value))} />;
});
