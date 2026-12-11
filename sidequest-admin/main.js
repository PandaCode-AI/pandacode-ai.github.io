// Starts the admin site with the real Supabase client. The public key is the
// same one the app ships with: it can only do what the database's rules allow.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { start } from './app.js';

const URL = 'https://lukygpfiyxopsjkstbiy.supabase.co';
const PUBLIC_KEY = 'sb_publishable_vlx11VBotbrKUxAOECHKyw_82s-3UqE';

start(createClient(URL, PUBLIC_KEY), document.getElementById('app'), URL);
