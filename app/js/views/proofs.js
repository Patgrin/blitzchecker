// Nachweis-Editor: Foto aufnehmen / Bild auswählen, Vorschau, Drehen, Entfernen, Upload-Status.
import { h, showError, confirmDialog, toast } from '../ui.js';
import { blobIsVolatile } from '../store.js';
import { MAX_PHOTOS, addLocal, rotateLocal, removeLocal, localPhotos, removeServerPhoto } from '../photos.js';
import { photoStrip } from './common.js';

let volatileWarned = false;

export function proofEditor({ targetType, targetId, serverPhotos = [], editable = true, allowPdf = false, onChange }) {
  const root = h('div', { class: 'proofs' });
  const urls = new Map();

  let run = 0;
  async function render() {
    const mine = ++run;
    const locals = await localPhotos(targetId);
    if (mine !== run) return;   // inzwischen läuft eine neuere Darstellung
    for (const u of urls.values()) URL.revokeObjectURL(u);
    urls.clear();
    const server = serverPhotos.filter((p) => !p.deleted_at);
    const count = locals.length + server.length;
    root.replaceChildren(
      server.length ? photoStrip(server, {
        compareHint: false,
        onDelete: editable ? async (p) => {
          if (!(await confirmDialog('Dieses Foto entfernen?', { ok: 'Entfernen', danger: true }))) return;
          try { await removeServerPhoto(p); p.deleted_at = new Date().toISOString(); render(); onChange?.(); } catch (e) { showError(e); }
        } : null,
      }) : null,
      locals.length ? h('div', { class: 'photos drafts' }, locals.map((r) => {
        const isPdf = r.mime === 'application/pdf';
        const url = r.blob && !isPdf ? URL.createObjectURL(r.blob) : null; if (url) urls.set(r.id, url);
        return h('div', { class: `photo local st-${r.unreadable ? 'error' : r.status}` },
          isPdf ? h('div', { class: 'pdf' }, '📄 ', r.name ?? 'PDF') : url ? h('img', { src: url, alt: 'Vorschau' }) : h('div', { class: 'pdf' }, '📷'),
          h('span', { class: 'up-state' }, r.unreadable ? 'Nicht mehr lesbar – bitte neu aufnehmen' : r.status === 'uploading' ? 'Lädt hoch …' : r.status === 'error' ? `Fehler: ${r.error ?? ''}` : 'Noch nicht gesendet'),
          editable && h('div', { class: 'photo-tools' },
            !isPdf && !r.unreadable && h('button', { class: 'mini', type: 'button', title: 'Drehen', onclick: async () => { try { await rotateLocal(r.id); render(); } catch (e) { showError(e); } } }, '⟳ Drehen'),
            h('button', { class: 'mini', type: 'button', title: 'Entfernen', onclick: async () => { try { await removeLocal(r.id); render(); onChange?.(); } catch (e) { showError(e); } } }, '🗑 Entfernen')));
      })) : null,
      editable && count < MAX_PHOTOS ? h('div', { class: 'row wrap' },
        picker('📷 Foto aufnehmen', true), picker(allowPdf ? '🖼️ Bild/Datei auswählen' : '🖼️ Bild auswählen', false)) : null,
      editable ? h('small', { class: 'hint' }, `${count}/${MAX_PHOTOS} Fotos. Falls die Kamera nicht erlaubt ist: „Bild auswählen“ funktioniert immer – in den Geräteeinstellungen kann der Kamerazugriff wieder erlaubt werden.`) : null,
    );
  }

  function picker(label, camera) {
    const input = h('input', { type: 'file', accept: allowPdf && !camera ? 'image/*,application/pdf' : 'image/*', multiple: !camera, hidden: true });
    if (camera) input.setAttribute('capture', 'environment');
    input.addEventListener('change', async () => {
      const files = [...input.files];
      input.value = '';
      for (const file of files) {
        try {
          const rec = await addLocal({ targetType, targetId, file, serverCount: serverPhotos.filter((p) => !p.deleted_at).length, allowPdf });
          if (blobIsVolatile(rec.id) && !volatileWarned) {
            volatileWarned = true;
            toast('Dieses Gerät kann Fotos gerade nicht zwischenspeichern (z. B. privater Modus). Bitte gleich abschicken – beim Neuladen der Seite gehen sie verloren.', 'info', 9000);
          }
        } catch (e) { showError(e); break; }
      }
      await render(); onChange?.();
    });
    return h('label', { class: 'btn secondary file-btn' }, label, input);
  }

  render();
  root.refresh = render;
  return root;
}
