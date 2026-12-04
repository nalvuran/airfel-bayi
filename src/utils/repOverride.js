// src/utils/repOverride.js
// Sahip: bayinin satış temsilcisini elle değiştirir. Değişiklik settings/repOverrides belgesinde tutulur;
// Excel yüklemesi bayinin kaydını değiştirse de dizin yazılırken bu temsilci uygulanır (writeDealerIndex).
import { collection, deleteField, doc, getDoc, getDocs, increment, query, serverTimestamp, setDoc, where, writeBatch } from 'firebase/firestore';
import { clearDealerIndexCache, loadDealerIndex, toIndexEntry, writeDealerIndex } from './dealerIndex';
import { invalidateRegistrations } from './registrationStore';
import { logActivity } from './activity';

const OV = (db) => doc(db, 'settings', 'repOverrides');

// Dizini (satışsız kopyası dahil) yeniden yazar; elle değiştirilenler writeDealerIndex içinde uygulanır
async function rewriteIndex(db, patch) {
  const { all } = await loadDealerIndex(db);
  const entries = all.map(({ search, ...e }) => e); // eslint-disable-line no-unused-vars
  await writeDealerIndex(db, patch ? patch(entries) : entries);
  clearDealerIndexCache();
}

// Geçmiş ziyaret kayıtlarını yeni temsilciye aktarır (her kayda değişiklik geçmişi yazılır)
async function moveRegs(db, { dealerId, to, user, profile }) {
  const snap = await getDocs(query(collection(db, 'registrations'), where('dealerId', '==', dealerId)));
  const regs = snap.docs.filter((d) => d.data().salesRepKey !== to.key);
  for (let i = 0; i < regs.length; i += 200) {
    const batch = writeBatch(db);
    regs.slice(i, i + 200).forEach((d) => {
      const r = d.data();
      const hRef = doc(collection(db, 'registrations', d.id, 'history'));
      batch.set(hRef, {
        action: 'edit', at: serverTimestamp(), byUid: user.uid, byName: profile?.name || user.email, byEmail: user.email,
        changes: [{ field: 'salesRep', label: 'Satış temsilcisi', from: r.salesRep ?? null, to: to.name }], photos: [],
      });
      batch.update(d.ref, {
        salesRep: to.name, salesRepKey: to.key,
        editedAt: serverTimestamp(), editedByUid: user.uid, editedByName: profile?.name || user.email,
        editCount: increment(1), lastHistoryId: hRef.id, syncAt: serverTimestamp(),
      });
    });
    await batch.commit();
  }
  if (regs.length) invalidateRegistrations();
  return regs.length;
}

/**
 * to: { name, key, managerName }  excelRep: Excel'deki temsilci adı (geri dönmek için gösterilir)
 */
export async function setDealerRep(db, { dealerId, dealerName, excelRep, to, alsoRegs, user, profile }) {
  await setDoc(OV(db), {
    [dealerId]: {
      salesRep: to.name, salesRepKey: to.key, regionManager: to.managerName ?? null,
      excelRep: excelRep ?? null, byName: profile?.name || user.email, at: serverTimestamp(),
    },
  }, { merge: true });
  await rewriteIndex(db);
  const moved = alsoRegs ? await moveRegs(db, { dealerId, to, user, profile }) : 0;
  logActivity('dealer.rep', { detail: `${dealerName}: ${excelRep || '-'} → ${to.name}${moved ? ` (${moved} kayıt aktarıldı)` : ''}`, ref: dealerId });
  return { moved };
}

// Elle değişikliği kaldırır: bayi yeniden Excel'deki temsilciye döner
export async function clearDealerRep(db, { dealerId, dealerName }) {
  await setDoc(OV(db), { [dealerId]: deleteField() }, { merge: true });
  const d = await getDoc(doc(db, 'dealers', dealerId));
  await rewriteIndex(db, (entries) => entries.map((e) => (e.i === dealerId && d.exists()
    ? { ...toIndexEntry(dealerId, d.data()), ...(e.gone ? { gone: 1 } : {}) } : e)));
  logActivity('dealer.rep', { detail: `${dealerName}: elle değiştirilen temsilci kaldırıldı, Excel'deki temsilciye dönüldü`, ref: dealerId });
}

/**
 * Toplu: bir distribütöre bağlı bütün (güncel listedeki) bayileri bir kişiye (to) geçirir.
 * alsoRegs: bu bayilerdeki geçmiş ziyaret kayıtları da o kişiye aktarılır.
 */
export async function moveDistributorDealers(db, { distributor, to, alsoRegs, user, profile }) {
  const [{ entries }, ov] = await Promise.all([
    loadDealerIndex(db),
    getDoc(OV(db)).then((d) => (d.exists() ? d.data() : {})),
  ]);
  const mine = entries.filter((e) => (e.x || '') === distributor && e.k !== to.key);
  if (!mine.length) return { dealers: 0, moved: 0 };
  const patch = {};
  mine.forEach((e) => {
    patch[e.i] = {
      salesRep: to.name, salesRepKey: to.key, regionManager: to.managerName ?? null,
      excelRep: ov[e.i]?.excelRep ?? e.r ?? null, byName: profile?.name || user.email, at: serverTimestamp(),
    };
  });
  await setDoc(OV(db), patch, { merge: true });
  await rewriteIndex(db);
  let moved = 0;
  if (alsoRegs) {
    const ids = mine.map((e) => e.i);
    const regs = [];
    for (let i = 0; i < ids.length; i += 30) {
      const snap = await getDocs(query(collection(db, 'registrations'), where('dealerId', 'in', ids.slice(i, i + 30))));
      snap.docs.forEach((d) => { if (d.data().salesRepKey !== to.key) regs.push(d); });
    }
    for (let i = 0; i < regs.length; i += 200) {
      const batch = writeBatch(db);
      regs.slice(i, i + 200).forEach((d) => {
        const r = d.data();
        const hRef = doc(collection(db, 'registrations', d.id, 'history'));
        batch.set(hRef, {
          action: 'edit', at: serverTimestamp(), byUid: user.uid, byName: profile?.name || user.email, byEmail: user.email,
          changes: [{ field: 'salesRep', label: 'Satış temsilcisi', from: r.salesRep ?? null, to: to.name }], photos: [],
        });
        batch.update(d.ref, {
          salesRep: to.name, salesRepKey: to.key,
          editedAt: serverTimestamp(), editedByUid: user.uid, editedByName: profile?.name || user.email,
          editCount: increment(1), lastHistoryId: hRef.id, syncAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
    moved = regs.length;
    if (moved) invalidateRegistrations();
  }
  logActivity('dealer.rep', { detail: `${distributor} distribütörüne bağlı ${mine.length} bayi → ${to.name}${moved ? ` (${moved} kayıt aktarıldı)` : ''}` });
  return { dealers: mine.length, moved };
}
