// ------------------------------------------------------------
//  Konfiguration – die Werte findest du in Supabase unter
//  Project Settings → API (bzw. "API Keys").
//  Der anon/publishable Key ist absichtlich öffentlich: Die Daten
//  schützt die Row Level Security aus schema.sql.
// ------------------------------------------------------------
export const SUPABASE_URL = 'https://dvzfexemgzplbvwelwez.supabase.co';
export const SUPABASE_ANON_KEY = 'DEIN-ANON-ODER-PUBLISHABLE-KEY';

// Name eurer Runde (erscheint in der App)
export const GROUP_NAME = 'Guinness Crew';

// Wie viele Liter ein Guinness bei euch hat (für die Liter-Statistik)
export const PINT_LITERS = 0.5;
