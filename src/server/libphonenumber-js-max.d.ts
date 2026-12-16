declare module 'libphonenumber-js/max' {
  export type CountryCode = string;

  export interface NumberFound {
    startsAt: number;
    endsAt: number;
    number: {
      number: string;
      country?: CountryCode;
      isValid(): boolean;
    };
  }

  export function findPhoneNumbersInText(
    text: string,
    options?:
      | CountryCode
      | { defaultCountry?: CountryCode; defaultCallingCode?: string; extended?: boolean },
  ): NumberFound[];
}
