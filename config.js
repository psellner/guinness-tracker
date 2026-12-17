// ------------------------------------------------------------
//  Konfiguration – die Werte findest du in Supabase unter
//  Project Settings → API (bzw. "API Keys").
//  Der anon/publishable Key ist absichtlich öffentlich: Die Daten
//  schützt die Row Level Security aus schema.sql.
// ------------------------------------------------------------
export const SUPABASE_URL = 'https://dvzfexemgzplbvwelwez.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_ci0UkQDmrifCazoo1WLF0A_XD8Hq4FY';

// Name eurer Runde (erscheint in der App)
export const GROUP_NAME = 'Guinness Crew';

// Wie viele Liter ein Guinness bei euch hat (für die Liter-Statistik)
export const PINT_LITERS = 0.5;

// Standardpreis pro Guinness in € (jede:r kann seinen eigenen in der App ändern)
export const DEFAULT_PRICE = 6.30;

// Öffentlicher Schlüssel für Push-Benachrichtigungen (VAPID). Der private Teil liegt nur in Supabase.
export const VAPID_PUBLIC_KEY = 'BIOan47Famvz5cWuxmp3abO77KJU1S9gBgodE4JrP5KpNOlkbQyjq9Z1X49Wsbrny4e7okdLfcx-wgEF-NqpMB0';
