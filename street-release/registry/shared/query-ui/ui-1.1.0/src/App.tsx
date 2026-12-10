import { useEffect, useMemo, useState } from "react";

type Outlet = {
  id: string;
  name: string;
  zone: string;
  address: string;
  phone: string;
  hours: string;
  counter?: string;
};

type Announcement = { id: string; title: string; body: string };
type PhoneEntry = { id: string; label: string; number: string };

type RuntimeStreet = {
  streetId: string;
  contentVersion: string;
  approvalId: string;
  approvedBy: string;
  announcements: Announcement[];
  phones: PhoneEntry[];
  outlets: Outlet[];
  config: {
    streetId: string;
    displayName: string;
    shortName: string;
    jurisdictionLabel: string;
    publicServicePhone: string;
    qrBaseUrl: string;
  };
  package: {
    streetId: string;
    releaseId: string;
    uiVersion: string;
    specRevision: string;
    builtAt: string;
  };
};

type SharedSpec = {
  specId: string;
  version: string;
  revision: string;
  displayVersion: string;
  title: string;
  approvalId: string;
  publicNotice: string;
  formatRule: string;
};

function parseStoreId(): string | null {
  const match = window.location.hash.match(/^#\/store\/([^/?]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

// v1.1.0：在关键词搜索之外新增辖区片区筛选。
export function App({ uiVersion }: { uiVersion: string }) {
  const [street, setStreet] = useState<RuntimeStreet | null>(null);
  const [spec, setSpec] = useState<SharedSpec | null>(null);
  const [loadError, setLoadError] = useState<string>("");
  const [query, setQuery] = useState("");
  const [zone, setZone] = useState("__all__");
  const [storeId, setStoreId] = useState<string | null>(parseStoreId);
  const [hoursOpen, setHoursOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetch("data/street.json", { cache: "no-cache" }), fetch("data/shared-spec.json", { cache: "no-cache" })])
      .then(async ([streetRes, specRes]) => {
        if (!streetRes.ok || !specRes.ok) throw new Error(`资料加载失败 street=${streetRes.status} spec=${specRes.status}`);
        const [streetJson, specJson] = await Promise.all([streetRes.json(), specRes.json()]);
        if (cancelled) return;
        setStreet(streetJson as RuntimeStreet);
        setSpec(specJson as SharedSpec);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : String(error));
      });
    const onHashChange = () => {
      setStoreId(parseStoreId());
      setHoursOpen(false);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => {
      cancelled = true;
      window.removeEventListener("hashchange", onHashChange);
    };
  }, []);

  const zones = useMemo(() => {
    if (!street) return [];
    return Array.from(new Set(street.outlets.map((o) => o.zone)));
  }, [street]);

  const filteredOutlets = useMemo(() => {
    if (!street) return [];
    const q = query.trim().toLowerCase();
    return street.outlets.filter((o) => {
      if (zone !== "__all__" && o.zone !== zone) return false;
      if (!q) return true;
      return [o.name, o.zone, o.address, o.phone, o.counter ?? ""].join(" ").toLowerCase().includes(q);
    });
  }, [street, query, zone]);

  if (loadError) {
    return (
      <main className="page">
        <p role="alert" data-testid="load-error">
          目录资料暂时无法打开：{loadError}
        </p>
      </main>
    );
  }
  if (!street || !spec) {
    return (
      <main className="page">
        <p data-testid="loading">正在加载街道目录…</p>
      </main>
    );
  }

  const store = storeId ? street.outlets.find((o) => o.id === storeId) ?? null : null;

  const backToList = () => {
    window.location.hash = "#/";
  };

  if (store) {
    return (
      <main className="page" data-testid="store-view">
        <button type="button" className="link-btn" data-testid="back-list" onClick={backToList}>
          ← 返回辖区目录
        </button>
        <header className="store-header">
          <p className="eyebrow">{street.config.jurisdictionLabel}</p>
          <h1 data-testid="store-name">{store.name}</h1>
          <p className="meta" data-testid="store-zone">
            片区：{store.zone}
          </p>
        </header>
        <section className="card">
          <dl className="facts">
            <dt>地址</dt>
            <dd data-testid="store-address">{store.address}</dd>
            <dt>电话</dt>
            <dd data-testid="store-phone">
              <a href={`tel:${store.phone}`}>{store.phone}</a>
            </dd>
            <dt>柜台</dt>
            <dd>{store.counter ?? store.address}</dd>
          </dl>
          <div className="actions">
            <button type="button" className="primary" data-testid="show-hours" onClick={() => setHoursOpen(true)}>
              查看营业时间
            </button>
            <button type="button" data-testid="print-counter" onClick={() => window.print()}>
              打印柜台页
            </button>
          </div>
          {hoursOpen && (
            <p className="hours" role="status" data-testid="hours-text">
              {store.hours}
            </p>
          )}
        </section>
        <Footer street={street} specRevision={spec.revision} uiVersion={uiVersion} />
      </main>
    );
  }

  return (
    <main className="page">
      <header className="hero">
        <div>
          <p className="eyebrow">维修网点目录 · 按街道公开发行</p>
          <h1 data-testid="street-name">{street.config.displayName}网点目录</h1>
          <p className="meta">
            <span data-testid="street-id" data-street-id={street.streetId}>
              街道编号 {street.streetId}
            </span>
            {" · "}
            <span data-testid="ui-version" data-ui-version={uiVersion}>
              共用查询界面 {uiVersion}（含辖区片区筛选）
            </span>
          </p>
        </div>
      </header>

      <section className="card spec-card" aria-labelledby="spec-title">
        <h2 id="spec-title">公开说明 · {spec.title}</h2>
        <p className="spec-version" data-testid="spec-version" data-spec-revision={spec.revision}>
          营业格式说明 {spec.displayVersion}（{spec.revision}，审批 {spec.approvalId}）
        </p>
        <p>{spec.publicNotice}</p>
        <p className="spec-rule">{spec.formatRule}</p>
        <a className="notice-link" data-testid="public-notice-link" href="public-notice.txt" target="_blank" rel="noreferrer">
          查看公开说明原文 public-notice.txt
        </a>
      </section>

      <section className="card" aria-labelledby="notice-title">
        <h2 id="notice-title">街道公告（仅本街道批准内容）</h2>
        <ul className="notice-list" data-testid="announcement-list">
          {street.announcements.map((a) => (
            <li key={a.id} data-testid={`announcement-${a.id}`}>
              <h3>{a.title}</h3>
              <p>{a.body}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="card" aria-labelledby="phone-title">
        <h2 id="phone-title">公开电话</h2>
        <ul className="phone-list" data-testid="phone-list">
          {street.phones.map((p) => (
            <li key={p.id} data-testid={`phone-${p.id}`}>
              <span>{p.label}</span>
              <a href={`tel:${p.number}`} data-testid={`phone-number-${p.id}`}>
                {p.number}
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section className="card" aria-labelledby="query-title">
        <h2 id="query-title">辖区查询（{street.config.jurisdictionLabel}）</h2>
        <label className="search-row">
          <span>搜索网点</span>
          <input
            type="search"
            data-testid="query-input"
            value={query}
            placeholder="输入网点名称 / 片区 / 地址 / 电话"
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label className="zone-row">
          <span>片区筛选（v1.1 新功能）</span>
          <select data-testid="zone-filter" value={zone} onChange={(e) => setZone(e.target.value)}>
            <option value="__all__">全部片区</option>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </label>
        <ul className="outlet-list" data-testid="outlet-list">
          {filteredOutlets.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                className="outlet-item"
                data-testid={`outlet-${o.id}`}
                onClick={() => {
                  window.location.hash = `#/store/${encodeURIComponent(o.id)}`;
                }}
              >
                <span className="outlet-main">
                  <strong>{o.name}</strong>
                  <small>
                    {o.zone} · {o.address}
                  </small>
                </span>
                <span className="outlet-phone">{o.phone}</span>
              </button>
            </li>
          ))}
          {filteredOutlets.length === 0 && <li className="empty">没有匹配的辖区网点，请更换关键词或片区。</li>}
        </ul>
      </section>

      <Footer street={street} specRevision={spec.revision} uiVersion={uiVersion} />
    </main>
  );
}

function Footer({ street, specRevision, uiVersion }: { street: RuntimeStreet; specRevision: string; uiVersion: string }) {
  return (
    <footer className="footer" data-testid="package-meta">
      <p>
        本次公开发行：<strong>{street.package.streetId}</strong> / <strong>{street.package.releaseId}</strong>
        {"　"}辖区内容 {street.contentVersion}（{street.approvalId}）
      </p>
      <p>
        共用查询界面 {uiVersion} · 共同营业格式说明 {specRevision} · 发行构建时间 {street.package.builtAt}
      </p>
      <p className="muted">本包为按街道交付的自包含公开发行包，可在空目录直接开站；不含未批准备注与维护员内部映射。</p>
    </footer>
  );
}
