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

// DR-02 (#780): validity gates ONLY on length 8–128 (inclusive) plus the
// not-common protections (expanded weak list, proje adı/şifre/password
// substrings under Turkish folding, repetition runs) — same contract as
// the backend isStrongPassword. Character classes below are advisory
// strength signals, never requirements.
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
]);

function validatePassword(password: string) {
  const errors = {
    tooShort: password.length < 8 || password.length > 128,
    noLower: !/[a-zçğıöşü]/.test(password),
    noUpper: !/[A-ZÇĞİÖŞÜ]/.test(password),
    noDigit: !/[0-9]/.test(password),
    noSymbol: !/[^A-Za-z0-9çğıöşüÇĞİÖŞÜ\s]/.test(password)
  };
  const folded = foldTurkishLocal(password);
  const isCommon =
    COMMON_WEAK.has(folded) ||
    folded.includes('sifre') ||
    folded.includes('password') ||
    folded.includes('dogruadres') ||
    /(.)\1{3,}/.test(password);

  return {
    isValid: !errors.tooShort && !isCommon,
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
        Karakter sınıfları öneridir; geçerlilik 8–128 uzunluk ve zayıf parola engeline dayanır (DR-02).
      </p>
    </Card>
  );
};
