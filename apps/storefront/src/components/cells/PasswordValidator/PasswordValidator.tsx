'use client';

import { useEffect, useState } from 'react';

import { CheckCircle } from '@medusajs/icons';

import { Card } from '@/components/atoms';
import { cn } from '@/lib/utils';

function foldTurkishLocal(value: string): string {
  return value
    .toLocaleLowerCase('tr-TR')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
}

// Canonical password policy (DA-FOUNDATION-COMPLETE-02 §2.1; supersedes
// DR-02): validity requires 8–128 code points PLUS one uppercase, one
// lowercase, one digit and one special character (whitespace never
// counts), plus the not-common protections — exactly the backend
// `evaluatePasswordPolicy` contract. Length counts Unicode code points
// and classes use Unicode properties on both sides.
const COMMON_WEAK = new Set([
  "12345678",
  "123456789",
  "1234567890",
  "12345678901",
  "123456789012",
  "password",
  "password1",
  "password12",
  "qwerty12",
  "qwerty123",
  "qwertyui",
  "abcdefgh",
  "abcdefg1",
  "11111111",
  "111111111",
  "00000000",
  "dogruadres",
  "dogruadres1",
  "sifre",
  "sifre123",
  "sifre1234",
  "sifre12345",
  "ilove123",
  "admin123",
  "letmein1",
  "welcome1",
  "monkey12",
  "qwertyui1",
  "11551155",
  "11223344",
  "12121212",
  "abababab",
  "abcabcab",
  "qazwsxed",
  "zxcvbnm1",
]);

function validatePassword(password: string) {
  // Same flag-free algorithm as the backend/storefront mirrors (see
  // evaluatePasswordStrength). Digit class is ASCII 0-9 on all sides.
  const codePointLength = [...password].length;
  let hasLower = false;
  let hasUpper = false;
  let hasDigit = false;
  let hasSpecial = false;
  for (const ch of password) {
    if (ch >= '0' && ch <= '9') { hasDigit = true; continue; }
    if (/\s/.test(ch)) continue;
    const lower = ch.toLowerCase();
    const upper = ch.toUpperCase();
    if (ch !== lower) hasUpper = true;
    else if (ch !== upper) hasLower = true;
    const isCasedLetter = ch !== lower || ch !== upper;
    const isCaselessLetter =
      /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\u1100-\u11FF\u0400-\u04FF\u0590-\u05FF\u05F3-\u05FF\u0600-\u06FF\u0900-\u097F\u0E01-\u0E7F\u0370-\u03FF\u10A0-\u10FF\u1E00-\u1EFF]/.test(ch);
    if (!isCasedLetter && !isCaselessLetter) hasSpecial = true;
  }
  const errors = {
    tooShort: codePointLength < 8 || codePointLength > 128,
    noLower: !hasLower,
    noUpper: !hasUpper,
    noDigit: !hasDigit,
    noSymbol: !hasSpecial
  };
  const folded = foldTurkishLocal(password);
  const isCommon =
    COMMON_WEAK.has(folded) ||
    [...COMMON_WEAK].some((weak) => weak.length >= 8 && folded.startsWith(weak)) ||
    folded.includes('sifre') ||
    folded.includes('password') ||
    folded.includes('dogruadres') ||
    /([\s\S])\1{3,}/.test(password) ||
    /^([\s\S])\1+$/.test(password);

  return {
    isValid:
      !errors.tooShort &&
      !errors.noLower &&
      !errors.noUpper &&
      !errors.noDigit &&
      !errors.noSymbol &&
      !isCommon,
    errors
  };
}

export const PasswordValidator = ({
  password,
  setError
}: {
  password: string;
  setError: (error: {
    isValid: boolean;
    lower: boolean;
    upper: boolean;
    '8chars': boolean;
    symbolOrDigit: boolean;
  }) => void;
}) => {
  const [newPasswordError, setNewPasswordError] = useState({
    isValid: false,
    lower: false,
    upper: false,
    '8chars': false,
    digit: false,
    symbol: false
  });

  useEffect(() => {
    const validation = validatePassword(password);

    setError({
      isValid: validation.isValid,
      lower: validation.errors.noLower,
      upper: validation.errors.noUpper,
      '8chars': validation.errors.tooShort,
      symbolOrDigit: validation.errors.noDigit || validation.errors.noSymbol
    });
    setNewPasswordError({
      isValid: validation.isValid,
      lower: validation.errors.noLower,
      upper: validation.errors.noUpper,
      '8chars': validation.errors.tooShort,
      digit: validation.errors.noDigit,
      symbol: validation.errors.noSymbol
    });
  }, [password, setError]);
  return (
    <Card className="p-4">
      <p
        className={cn(
          'label-md mb-2 flex items-center gap-2',
          newPasswordError['8chars'] ? 'text-red-700' : 'text-green-700'
        )}
      >
        <CheckCircle /> At least 8 characters
      </p>
      <p
        className={cn(
          'label-md mb-2 flex items-center gap-2',
          newPasswordError['lower'] ? 'text-red-700' : 'text-green-700'
        )}
      >
        <CheckCircle /> One lowercase letter
      </p>
      <p
        className={cn(
          'label-md mb-2 flex items-center gap-2',
          newPasswordError['upper'] ? 'text-red-700' : 'text-green-700'
        )}
      >
        <CheckCircle /> One uppercase letter
      </p>
      <p
        className={cn(
          'label-md mb-2 flex items-center gap-2',
          newPasswordError['digit'] ? 'text-red-700' : 'text-green-700'
        )}
      >
        <CheckCircle /> One number
      </p>
      <p
        className={cn(
          'label-md mb-2 flex items-center gap-2',
          newPasswordError['symbol'] ? 'text-red-700' : 'text-green-700'
        )}
      >
        <CheckCircle /> One special character
      </p>
      <p className="label-md mb-2 text-slate-600">
        En az 8, en fazla 128 karakter; bir büyük harf, bir küçük harf, bir rakam ve bir özel karakter zorunludur. Boşluk özel karakter sayılmaz.
      </p>
    </Card>
  );
};
