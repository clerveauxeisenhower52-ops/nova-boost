// Les annonces (bannière + pastille de la cloche) se chargent avec les réglages : même écran de notifications.
import './announcement.js';
import { api, askForm } from './live.js';

const SETTINGS = [
  { key: 'language', label: 'Langue', values: ['fr', 'en'], defaultValue: 'fr' },
  { key: 'currency', label: 'Devise', values: ['HTG', 'USD'], defaultValue: 'HTG' },
  { key: 'notifications_enabled', label: 'Notifications', values: ['true', 'false'], defaultValue: 'true' }
];

async function loadSettings(auth) {
  const response = await api(auth, '/api/settings', { method: 'GET' });
  const data = response?.data || {};
  return data.settings || data || {};
}

async function saveSetting(auth, key, value) {
  const response = await api(auth, '/api/settings', {
    method: 'POST',
    body: { key, value }
  });
  return response?.data?.ok === true;
}

export async function openSettings(auth, notify) {
  let current = {};

  try {
    current = await loadSettings(auth);
  } catch (error) {
    console.error('Chargement des réglages :', error);
    notify('Impossible de charger tes réglages pour le moment.');
    return;
  }

  const fields = SETTINGS.map(setting => ({
    name: setting.key,
    label: `${setting.label} — valeurs possibles : ${setting.values.join(', ')}`,
    value: String(current[setting.key] ?? setting.defaultValue),
    maxLength: 20
  }));

  const values = await askForm({
    title: 'Réglages',
    submit: 'Enregistrer',
    fields,
    validate: input => {
      for (const setting of SETTINGS) {
        const value = String(input[setting.key] || '').trim();
        if (!setting.values.includes(value)) {
          return `${setting.label} doit être : ${setting.values.join(' ou ')}.`;
        }
      }
      return '';
    }
  });

  if (!values) return;

  let saved = true;

  for (const setting of SETTINGS) {
    const value = String(values[setting.key] || '').trim();
    try {
      const ok = await saveSetting(auth, setting.key, value);
      if (!ok) saved = false;
    } catch (error) {
      console.error(`Enregistrement du réglage ${setting.key} :`, error);
      saved = false;
    }
  }

  notify(saved ? 'Tes réglages ont été enregistrés.' : 'Certains réglages n’ont pas pu être enregistrés.');
}
