// src/pages/DealerDetailPage.jsx
import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { EditRegistration, History, OwnerActions } from '../components/RegistrationEditor';
import { loadHistory } from '../utils/registrationEdit';
import DevreyeTable from '../components/DevreyeTable';
import DealerNotes from '../components/DealerNotes';
import { DealerBrands, DealerFollowUp, DealerLocation, DealerRequests, TrendLine } from '../components/DealerExtras';
import { Photo, Lightbox, SLOT_LABEL } from '../components/Photos';
import { Alert, Badge, Card, Info, PageHeader, Skeleton, StatusBadge } from '../components/ui';
import { clearRegistrationsCache } from './RegistrationsPage';
import { installWaitDays, overdueInstall } from '../utils/registrationStore';
import { getDealerIndex, loadRepOverrides } from '../utils/dealerIndex';
import { clearDealerRep, setDealerRep } from '../utils/repOverride';
import { useTeam } from '../utils/team';

// Satış rakamları kapatılmış kullanıcı bayinin tam kaydını okuyamaz; bilgiler satışsız dizinden gelir
const fromIndex = (e) => (e ? {
  name: e.n, city: e.c, district: e.d, status: e.s, sbuSegment: e.g, salesRep: e.r, salesRepKey: e.k, distributor: e.x,
  regionManager: e.m, platformId: e.p, region: e.e, sapNo: e.sb, currentClass: e.cc, servicesStatus: e.ss,
  createdDate: e.cd ? new Date(e.cd) : null, sales: null,
} : null);

const toDate = (v) => (v?.toDate ? v.toDate() : v instanceof Date ? v : null);
const fmtDate = (v, withTime) => {
  const d = toDate(v);
  if (!d) return '-';
  return withTime
    ? d.toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('tr-TR');
};
const yesNo = (v) => (v === true ? <Badge tone="success">Evet</Badge> : v === false ? <Badge>Hayır</Badge> : '-');

/* ---------- Sahip: bayinin temsilcisini elle değiştir ---------- */

function RepChanger({ dealerId, dealer, override, regCount, onChanged }) {
  const { user, userProfile } = useAuth();
  const team = useTeam();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [alsoRegs, setAlsoRegs] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const currentKey = override?.salesRepKey || dealer.salesRepKey;
  // Bayi verebileceğimiz kişiler: temsilciler (ve kendi bayisi olan bölge müdürleri)
  const people = [...team.reps, ...team.managers].filter((p) => p.key !== currentKey)
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));

  const save = async () => {
    const p = team.byKey[key];
    if (!p) return;
    const mgr = p.role === 'rep' ? team.byKey[p.managerKey]?.name : p.name;
    if (!window.confirm(`${dealer.name} bayisi ${p.name} adlı kişiye geçsin mi?${alsoRegs && regCount ? ` Bayinin ${regCount} ziyaret kaydı da ona aktarılacak.` : ''}`)) return;
    setBusy(true); setMsg(null);
    try {
      const res = await setDealerRep(db, {
        dealerId, dealerName: dealer.name, excelRep: override?.excelRep ?? dealer.salesRep,
        to: { name: p.name, key: p.key, managerName: mgr || null }, alsoRegs, user, profile: userProfile,
      });
      setMsg({ ok: true, text: `Bayi ${p.name} adlı kişiye geçti${res.moved ? `, ${res.moved} kayıt aktarıldı` : ''}.` });
      setOpen(false); setKey(''); setAlsoRegs(false); onChanged();
    } catch (e) {
      setMsg({ ok: false, text: e.code === 'permission-denied' ? 'Bu işlem için iznin yok.' : e.message });
    } finally { setBusy(false); }
  };

  const revert = async () => {
    if (!window.confirm(`Elle yapılan değişiklik kaldırılsın, bayi Excel'deki temsilciye (${dealer.salesRep || '-'}) dönsün mü? Aktarılmış kayıtlar olduğu gibi kalır.`)) return;
    setBusy(true); setMsg(null);
    try { await clearDealerRep(db, { dealerId, dealerName: dealer.name }); setMsg({ ok: true, text: 'Bayi Excel\'deki temsilciye döndü.' }); onChanged(); }
    catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };

  return (
    <div className="mt-12" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
      <div className="row" style={{ gap: 16 }}>
        <button className="btn-link text-sm" disabled={busy} onClick={() => setOpen((x) => !x)}>Temsilciyi değiştir</button>
        {override && <button className="btn-link text-sm" disabled={busy} onClick={revert}>Excel'deki temsilciye geri dön</button>}
      </div>
      {open && (
        <div className="mt-12" style={{ display: 'grid', gap: 10, maxWidth: 460 }}>
          <select className="select" value={key} onChange={(e) => setKey(e.target.value)} disabled={busy}>
            <option value="">Yeni temsilciyi seç</option>
            {people.map((p) => <option key={p.key} value={p.key}>{p.name}{p.role === 'regionManager' ? ' (bölge müdürü)' : ''}</option>)}
          </select>
          {regCount > 0 && (
            <label className="check" style={{ display: 'flex' }}>
              <input type="checkbox" checked={alsoRegs} onChange={(e) => setAlsoRegs(e.target.checked)} disabled={busy} />
              Bayinin geçmiş {regCount} ziyaret kaydını da yeni temsilciye aktar
            </label>
          )}
          <div className="text-xs muted">Bu değişiklik sonraki Excel yüklemelerinde de geçerli kalır. Excel'deki temsilciye istediğin zaman geri dönebilirsin.</div>
          <div className="row">
            <button className="btn btn-primary btn-sm" disabled={busy || !key} onClick={save}>{busy ? 'Kaydediliyor…' : 'Kaydet'}</button>
            <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setOpen(false)}>Vazgeç</button>
          </div>
        </div>
      )}
      {msg && <div className="text-sm mt-8" style={{ fontWeight: 700, color: msg.ok ? 'var(--green)' : 'var(--danger)' }}>{msg.text}</div>}
    </div>
  );
}

/* ---------- Saha kaydı ---------- */

function Registration({ r, onOpen, canEdit, isOwner, onChanged, onRemoved }) {
  const [editing, setEditing] = useState(false);
  const missingAfter = !r.photoFiles?.exteriorAfter && !r.photoFiles?.interiorAfter && !r.photos?.exteriorAfter && !r.photos?.interiorAfter;
  const loc = r.location ? `https://www.google.com/maps?q=${r.location.lat},${r.location.lng}` : r.mapsUrl;
  const slots = Object.keys(SLOT_LABEL).filter((s) => r.photos?.[s] || r.photoFiles?.[s]);
  const removedSlots = Object.keys(r.photosRemoved || {}).filter((s) => !r.photoFiles?.[s] && !r.photos?.[s]);

  // Fotoğrafın önceki halleri (Düzenle ile yeni hali eklendiyse): eskiden yeniye, tarihleriyle
  const [versions, setVersions] = useState({});
  useEffect(() => {
    if (!r.editCount) { setVersions({}); return undefined; }
    let alive = true;
    loadHistory(db, r.id).then((items) => {
      if (!alive) return;
      const out = {}; const since = {};
      const ms = (h) => h.at?.toMillis?.() ?? Infinity; // henüz sunucuya gitmemiş değişiklik en yenisidir
      [...items].sort((x, y) => ms(x) - ms(y)).forEach((h) => (h.photos || []).forEach((p) => {
        if (p.removed) { out[p.slot] = []; delete since[p.slot]; return; }
        if (!p.newPhotoId) return;
        const from = since[p.slot] ?? r.createdAt;
        const prev = p.oldPhotoId ? { info: { photoId: p.oldPhotoId } } : (r.photos?.[p.slot] ? { driveUrl: r.photos[p.slot] } : null);
        if (prev) (out[p.slot] ||= []).push({ ...prev, at: from });
        since[p.slot] = h.at || new Date();
      }));
      Object.keys(since).forEach((k) => { if (out[k]) out[k].currentAt = since[k]; });
      setVersions(out);
    }).catch(() => {});
    return () => { alive = false; };
  }, [r.id, r.editCount]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div style={{ borderTop: '1px solid var(--border)', paddingTop: 16, marginTop: 16 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 15 }}>{fmtDate(r.createdAt, true)}</div>
          <div className="text-sm muted" style={{ marginTop: 2 }}>
            {r.salesRep}{r.source === 'legacySheets' && ' · eski sistemden'}
            {r.afterPhotosAt && ` · sonrası fotoğrafı ${fmtDate(r.afterPhotosAt)}`}
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {r.editCount > 0 && <Badge>Düzenlendi · {fmtDate(r.editedAt)}</Badge>}
          {r.attention && <Badge tone="warn">Kurulumdan sonra değiştirildi</Badge>}
          {overdueInstall({ ...r, date: toDate(r.createdAt) }) && <Badge tone="danger">Kurulum {installWaitDays({ date: toDate(r.createdAt) })} gündür bekliyor</Badge>}
          {r.needsReview && <Badge tone="warn">Kontrol gerekli</Badge>}
        </div>
      </div>

      <div className="info-grid mt-12">
        <Info label="Görüşülen kişi">{r.contactName}</Info>
        <Info label="Firma ünvanı">{r.companyTitle}</Info>
        <Info label="Distribütör">{r.distributor}</Info>
        <Info label="Tabela talebi">{yesNo(r.signRequest)}</Info>
        <Info label="Stant talebi">{yesNo(r.standRequest)}</Info>
        {r.phone && <Info label="Telefon"><a href={`tel:${r.phone}`} style={{ color: 'var(--red)' }}>{r.phone}</a></Info>}
        {r.email && <Info label="E-posta"><a href={`mailto:${r.email}`} style={{ color: 'var(--red)' }}>{r.email}</a></Info>}
        <Info label="Konum">{loc ? <a href={loc} target="_blank" rel="noreferrer" style={{ color: 'var(--red)' }}>Haritada aç</a> : null}</Info>
      </div>
      {r.needsReview && r.reviewReasons?.length > 0 && <div className="text-xs mt-8" style={{ color: 'var(--amber)' }}>{r.reviewReasons.join('; ')}</div>}

      {slots.length > 0 && (
        <div className="mt-16" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 12 }}>
          {slots.flatMap((s) => {
            const old = versions[s] || [];
            if (!old.length) {
              return [<Photo key={s} info={r.photoFiles?.[s]} driveUrl={r.photos?.[s]} label={SLOT_LABEL[s]}
                onOpen={(p) => onOpen({ ...p, label: `${p.label} · ${fmtDate(r.createdAt)}` })} />];
            }
            // İlk hali → ara haller → güncel hali
            return [
              ...old.map((v, i) => {
                const label = `${SLOT_LABEL[s]} · ${i === 0 ? 'ilk hali' : 'önceki hali'} (${fmtDate(v.at)})`;
                return <Photo key={`${s}-${i}`} info={v.info} driveUrl={v.driveUrl} label={label} onOpen={(p) => onOpen({ ...p, label })} />;
              }),
              <Photo key={s} info={r.photoFiles?.[s]} label={`${SLOT_LABEL[s]} · güncel hali (${fmtDate(old.currentAt)})`}
                onOpen={(p) => onOpen({ ...p, label: `${SLOT_LABEL[s]} · güncel hali (${fmtDate(old.currentAt)})` })} />,
            ];
          })}
        </div>
      )}
      {removedSlots.length > 0 && (
        <div className="text-xs muted mt-8" style={{ fontWeight: 600 }}>
          {removedSlots.map((s) => SLOT_LABEL[s]).join(', ')} fotoğrafı yönetici tarafından kaldırıldı.
        </div>
      )}
      <History r={r} onOpenPhoto={(p) => onOpen({ ...p, label: `${p.label} · ${fmtDate(r.createdAt)}` })} />

      {canEdit && !editing && (
        <div className="reg-actions">
          <button className="btn btn-secondary btn-sm" onClick={() => setEditing(true)}>Düzenle</button>
          {missingAfter && (r.signRequest || r.standRequest) && (
            <button className="btn btn-secondary btn-sm" onClick={() => setEditing(true)}>+ Kurulum fotoğrafı ekle</button>
          )}
        </div>
      )}
      {editing && <EditRegistration r={r} onCancel={() => setEditing(false)} onDone={(queued) => { setEditing(false); clearRegistrationsCache(); onChanged(queued); }} />}
      {isOwner && !editing && <OwnerActions r={r} onChanged={() => { clearRegistrationsCache(); onChanged(); }} onDeleted={(msg) => { clearRegistrationsCache(); onRemoved(msg); }} />}
    </div>
  );
}

/* ---------- Sayfa ---------- */

function DetailSkeleton() {
  return (
    <div className="page-narrow" style={{ maxWidth: 1000 }} aria-busy="true">
      <Skeleton width={80} height={14} />
      <Skeleton width="70%" height={26} style={{ marginTop: 16 }} />
      <Skeleton width="45%" height={14} style={{ marginTop: 10, marginBottom: 20 }} />
      <div className="card"><Skeleton width="30%" height={16} /><Skeleton height={80} style={{ marginTop: 14 }} /></div>
      <div className="card"><Skeleton width="30%" height={16} /><Skeleton height={100} style={{ marginTop: 14 }} /></div>
    </div>
  );
}

export default function DealerDetailPage() {
  const { id } = useParams();
  const { user, userProfile, isOwner, isRep, canRegister, hideSales } = useAuth();
  const location = useLocation();
  const [notice, setNotice] = useState('');
  const [justSaved] = useState(!!location.state?.saved);
  const [reload, setReload] = useState(0);
  const [dealer, setDealer] = useState(undefined);
  const [override, setOverride] = useState(null); // elle değiştirilen temsilci (yoksa null)
  const [regs, setRegs] = useState(null);
  const [error, setError] = useState(null);
  const [lightbox, setLightbox] = useState(null);
  const [gone, setGone] = useState(false);
  useEffect(() => { getDealerIndex(db).then((idx) => setGone(!!(idx.all || []).find((e) => e.i === id)?.gone)).catch(() => {}); }, [id]);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    Promise.all([
      hideSales
        ? getDealerIndex(db).then((idx) => fromIndex((idx.all || idx.entries).find((e) => e.i === id)))
        : getDoc(doc(db, 'dealers', id)).then((d) => (d.exists() ? d.data() : null)),
      getDocs(query(collection(db, 'registrations'), where('dealerId', '==', id))),
    ]).then(([d, r]) => {
      if (cancelled) return;
      setDealer(d);
      setRegs(r.docs.map((x) => ({ id: x.id, ...x.data() }))
        .sort((a, b) => (toDate(b.createdAt)?.getTime() ?? 0) - (toDate(a.createdAt)?.getTime() ?? 0)));
    }).catch((e) => { if (!cancelled) setError(e.message); });
    // Elle değiştirilen temsilci (satış gizli kullanıcıda bilgi zaten dizinden, değiştirilmiş haliyle gelir)
    if (!hideSales) loadRepOverrides(db).then((ov) => { if (!cancelled) setOverride(ov[id] || null); }).catch(() => {});
    return () => { cancelled = true; };
  }, [id, reload, hideSales]);

  // Sahip her kaydı, temsilci kendi kayıtlarını düzenler; yönetici sadece izler
  const canEdit = (r) => isOwner || (isRep && (r.createdByUid === user?.uid ||
    (!!userProfile?.salesRepKey && r.salesRepKey === userProfile.salesRepKey)));

  const back = { to: '/dealers', label: 'Bayiler' };
  if (error) return <div className="page"><Link to="/dealers" className="back-link">← Bayiler</Link><Alert tone="danger">Bayi yüklenemedi: {error}</Alert></div>;
  if (dealer === undefined) return <DetailSkeleton />;
  if (dealer === null) return <div className="page"><Link to="/dealers" className="back-link">← Bayiler</Link><Alert tone="warn">{hideSales ? `Bu bayinin bilgileri henüz hazır değil (${id}). Yönetici uygulamayı açınca hazır olur; biraz sonra tekrar dene.` : `Bu kodla bir bayi bulunamadı: ${id}`}</Alert></div>;

  return (
    <div className="page-narrow" style={{ maxWidth: 1000 }}>
      <PageHeader
        back={back}
        title={dealer.name}
        subtitle={
          <span className="row" style={{ gap: 8 }}>
            <span>{dealer.platformId || 'Platform ID yok'} · {[dealer.district, dealer.city].filter(Boolean).join(', ')}</span>
            <StatusBadge status={dealer.status} />
            {gone && <Badge tone="warn">Güncel Customer Data'da yok</Badge>}
          </span>
        }
      />

      <Card title="Bayi bilgileri">
        <div className="info-grid">
          <Info label="Satış temsilcisi">
            {override ? override.salesRep : dealer.salesRep}
            {override && <div className="text-xs muted" style={{ fontWeight: 600, marginTop: 2 }}>Elle değiştirildi · Excel'de: {dealer.salesRep || '-'}</div>}
          </Info>
          <Info label="Bölge müdürü">{override?.regionManager || dealer.regionManager}</Info>
          <Info label="Bölge">{dealer.region}</Info>
          <Info label="Distribütör">{dealer.distributor}</Info>
          <Info label="Segment">{dealer.sbuSegment}</Info>
          {dealer.currentClass && <Info label="Güncel sınıf">{dealer.currentClass}</Info>}
          <Info label="Açılış tarihi">{fmtDate(dealer.createdDate)}</Info>
          {dealer.sapNo && <Info label="SAP No">{dealer.sapNo}</Info>}
          {dealer.servicesStatus && <Info label="Servis">{dealer.servicesStatus}</Info>}
        </div>
        {isOwner && (
          <RepChanger dealerId={id} dealer={dealer} override={override} regCount={regs?.length || 0}
            onChanged={() => { clearRegistrationsCache(); setReload((x) => x + 1); }} />
        )}
      </Card>

      {!hideSales && (
        <Card title="Devreye alım (adet)">
          <DevreyeTable sales={dealer.sales} />
          <TrendLine sales={dealer.sales} />
        </Card>
      )}

      <DealerLocation dealer={{ i: id, n: dealer.name }} regs={regs} city={dealer.city} district={dealer.district} />
      <DealerFollowUp dealer={{ i: id, n: dealer.name }} />
      <DealerRequests dealer={{ i: id, n: dealer.name }} onOpenPhoto={setLightbox} />
      <DealerBrands regs={regs} sales={dealer.sales} hideShare={hideSales} />

      <DealerNotes dealerId={id} />

      <Card
        title={`Saha kayıtları${regs ? ` (${regs.length})` : ''}`}
        actions={canRegister ? <Link to={`/registrations/new?dealer=${encodeURIComponent(id)}`} className="btn btn-primary btn-sm">+ Yeni kayıt ekle</Link> : null}
      >
        {justSaved && !notice && <Alert tone="success">✓ Kayıt kaydedildi.</Alert>}
        {notice && <Alert tone="success">{notice}</Alert>}
        {regs?.length === 0 && <p className="text-sm muted">Bu bayi için henüz saha kaydı yok.</p>}
        {regs?.map((r) => (
          <Registration key={r.id} r={r} onOpen={setLightbox} canEdit={canEdit(r)} isOwner={isOwner}
            onChanged={(queued) => { if (queued === true) setNotice('Değişiklik telefonda saklandı; bağlantı gelince otomatik gönderilecek.'); setReload((x) => x + 1); }}
            onRemoved={(msg) => { setNotice(msg); setReload((x) => x + 1); }} />
        ))}
      </Card>

      <Lightbox photo={lightbox} onClose={() => setLightbox(null)} />
    </div>
  );
}
