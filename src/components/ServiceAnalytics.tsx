import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Info } from "lucide-react";
import { EmployeeAvatar } from "./employees/EmployeeAvatar";
import { Badge, Button, Card } from "./ui";
import type { ServiceEvent } from "../services/serviceService";
import { aggregateServiceAnalytics, clientServiceHistory, employeeServiceHistory, filterServiceRecords, rankServices, type RankedCount, type ServiceAnalyticsFilter } from "../utils/serviceAnalytics";
import { aggregateProvinceServices, DEFAULT_PROVINCE_VIEWBOX, panProvinceViewBox, provinceBoundaryName, provinceClientEvents, provinceViewBoxString, serviceProvinceColor, zoomProvinceViewBox } from "../utils/serviceProvince";
import philippinesProvincesRaw from "../assets/philippines-provinces.geojson?raw";
import "./service-map.css";

type EmployeeInfo = { fullName: string; profilePhotoPath?: string | null };
type Props = { events: ServiceEvent[]; employeeById: Map<string, EmployeeInfo>; onViewRecords: (ids: string[] | null) => void; selectedRecordIds: string[] | null; onOpenResults: (title: string, records: ServiceEvent[], subtitle?: string) => void };
type ProvinceGeometry = { type: "Polygon"; coordinates: number[][][] } | { type: "MultiPolygon"; coordinates: number[][][][] };
type ProvinceFeature = { properties: { name: string }; geometry: ProvinceGeometry };
const provinceFeatures = (JSON.parse(philippinesProvincesRaw) as { features: ProvinceFeature[] }).features;
const provinceNames = [...new Set(provinceFeatures.map(feature => provinceBoundaryName(feature.properties.name)))];
const mapX = (longitude: number) => 175 + (longitude - 116) / 11.5 * 650;
const mapY = (latitude: number) => 50 + (21.5 - latitude) / 17 * 900;
const provincePaths = provinceFeatures.map(feature => {
  const polygons = feature.geometry.type === "Polygon" ? [feature.geometry.coordinates] : feature.geometry.coordinates;
  return { name: provinceBoundaryName(feature.properties.name), key: feature.properties.name, path: polygons.flatMap(polygon =>
    polygon.map(ring => ring.map(([longitude, latitude], index) => `${index ? "L" : "M"}${mapX(longitude).toFixed(1)},${mapY(latitude).toFixed(1)}`).join(" ") + " Z")).join(" ") };
});
const provinceContentBounds = provincePaths.reduce((bounds, feature) => {
  for (const match of feature.path.matchAll(/[ML](-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)) {
    const x = Number(match[1]), y = Number(match[2]);
    bounds.left = Math.min(bounds.left, x); bounds.right = Math.max(bounds.right, x);
    bounds.top = Math.min(bounds.top, y); bounds.bottom = Math.max(bounds.bottom, y);
  }
  return bounds;
}, { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
function Ranking({ title, rows, employeeById, onSelect }: { title: string; rows: RankedCount[]; employeeById?: Map<string, EmployeeInfo>; onSelect: (row: RankedCount) => void }) {
  const top = rows.slice(0, 5);
  const max = top[0]?.count ?? 1;
  return <Card className="min-w-0"><h3 className="text-sm font-semibold text-slate-900">{title}</h3>
    {top.length === 0 ? <p className="mt-5 text-sm text-slate-500">No matching Services.</p> : <ol className="mt-4 space-y-3">{top.map((item, index) => {
      const employee = employeeById?.get(item.key);
      return <li key={item.key} className="min-w-0"><button type="button" onClick={() => onSelect(item)} className="flex w-full min-w-0 items-center gap-2 rounded-lg text-left text-sm hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><span className="w-5 shrink-0 text-xs text-slate-400">{index + 1}.</span>
        {employeeById && <EmployeeAvatar employeeId={item.key} name={employee?.fullName ?? "Employee unavailable"} profilePhotoPath={employee?.profilePhotoPath} size="sm" />}
        <span className="min-w-0 flex-1 break-words text-slate-700">{employeeById ? employee?.fullName ?? "Employee unavailable" : item.label}</span><span className="shrink-0 font-semibold text-slate-900">{item.count}</span></button>
        <div className="ml-7 mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-500" style={{ width: `${item.count / max * 100}%` }} /></div></li>;
    })}</ol>}</Card>;
}

export function ServiceAnalytics({ events, employeeById, onViewRecords, selectedRecordIds, onOpenResults }: Props) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedClientKey, setSelectedClientKey] = useState<string | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [tooltipPosition, setTooltipPosition] = useState({ x: 8, y: 8 });
  const [mapView, setMapView] = useState(DEFAULT_PROVINCE_VIEWBOX);
  const [dragging, setDragging] = useState(false);
  const [attributionOpen, setAttributionOpen] = useState(false);
  const attributionRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const mapViewRef = useRef(mapView);
  const dragRef = useRef<{ x: number; y: number; startX: number; startY: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  mapViewRef.current = mapView;
  useEffect(() => {
    if (!attributionOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !attributionRef.current?.contains(event.target)) setAttributionOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setAttributionOpen(false); };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("pointerdown", onPointerDown); document.removeEventListener("keydown", onKeyDown); };
  }, [attributionOpen]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return;
      const next = zoomProvinceViewBox(mapViewRef.current, event.deltaY < 0 ? "in" : "out", rect.width, rect.height,
        provinceContentBounds, event.clientX - rect.left, event.clientY - rect.top);
      mapViewRef.current = next;
      setMapView(next);
    };
    map.addEventListener("wheel", onWheel, { passive: false });
    return () => map.removeEventListener("wheel", onWheel);
  }, []);
  const changeZoom = (direction: "in" | "out") => setMapView(previous => {
    const rect = svgRef.current?.getBoundingClientRect();
    return rect ? zoomProvinceViewBox(previous, direction, rect.width, rect.height, provinceContentBounds) : previous;
  });
  const onMapPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 || mapView.width >= DEFAULT_PROVINCE_VIEWBOX.width) return;
    dragRef.current = { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, moved: false };
  };
  const onMapPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) {
      const provincePath = event.target instanceof Element ? event.target.closest<SVGPathElement>("[data-province-name]") : null;
      const provinceName = provincePath?.getAttribute("data-province-name") ?? null;
      setHoveredKey(previous => previous === provinceName ? previous : provinceName);
      if (provinceName) {
        const rect = mapRef.current?.getBoundingClientRect();
        if (rect) setTooltipPosition({ x: Math.max(8, Math.min(event.clientX - rect.left + 12, rect.width - 180)), y: Math.max(8, Math.min(event.clientY - rect.top + 12, rect.height - 76)) });
      }
      return;
    }
    const deltaX = event.clientX - drag.x, deltaY = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 5) {
      drag.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
      setHoveredKey(null);
    }
    drag.x = event.clientX; drag.y = event.clientY;
    if (!drag.moved) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setMapView(previous => panProvinceViewBox(previous, deltaX, deltaY, rect.width, rect.height, provinceContentBounds));
  };
  const onMapPointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!dragRef.current) return;
    suppressClickRef.current = dragRef.current.moved;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setDragging(false);
    window.setTimeout(() => { suppressClickRef.current = false; }, 0);
  };
  const analytics = useMemo(() => aggregateServiceAnalytics(events), [events]);
  const provinceData = useMemo(() => aggregateProvinceServices(events, provinceNames), [events]);
  const selectedProvince = selectedKey ? provinceData.provinces.get(selectedKey) : undefined;
  const hoveredProvince = hoveredKey ? provinceData.provinces.get(hoveredKey) : undefined;
  useEffect(() => { if (selectedRecordIds === null) { setSelectedKey(null); setSelectedClientKey(null); } }, [selectedRecordIds]);
  const selectProvince = (name: string) => {
    const province = provinceData.provinces.get(name);
    if (!province) return;
    setSelectedKey(name);
    setSelectedClientKey(null);
    onViewRecords(province.events.map(event => event.id));
  };
  const selectClient = (key: string) => {
    if (!selectedProvince) return;
    setSelectedClientKey(key);
    onViewRecords(provinceClientEvents(selectedProvince, key).map(event => event.id));
  };
  return <section className="space-y-4" aria-label="Service analytics">
    <div><h2 className="text-lg font-semibold text-slate-900">Service Analytics</h2><p className="text-sm text-slate-500">Activity from this workspace's Service records.</p></div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{([ ["Total Services", analytics.total, "all", "All Services"], ["Completed Services", analytics.completed, "completed", "Completed Services"], ["Active / In Service", analytics.active, "in_service", "Active / In Service"], ["Cancelled", analytics.cancelled, "cancelled", "Cancelled Services"] ] as const).map(([label, count, filter, title]) => <button key={label} type="button" onClick={() => onOpenResults(title, filterServiceRecords(events, filter as ServiceAnalyticsFilter))} className="w-full rounded-2xl border border-slate-200 bg-white p-6 text-left shadow-sm transition-colors hover:border-brand-300 hover:bg-brand-50/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-2 text-2xl font-semibold text-slate-900">{count}</p></button>)}</div>
    <div className="grid gap-4 lg:grid-cols-2"><Ranking title="Top Employees by Services" rows={analytics.employees} employeeById={employeeById} onSelect={row => onOpenResults(`Services — ${employeeById.get(row.key)?.fullName ?? row.label}`, employeeServiceHistory(events, row.key), `${row.count} completed Services`)} /><Ranking title="Most Serviced Clients" rows={analytics.clients} onSelect={row => onOpenResults(row.label, clientServiceHistory(events, row.key), `${row.count} completed Services`)} /></div>
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h3 className="font-semibold text-slate-900">Service Distribution</h3><p className="text-sm text-slate-500">Completed Services by Philippine province</p></div>
        {provinceData.unmapped > 0 && <Badge tone="info">{provinceData.unmapped} completed Service location{provinceData.unmapped === 1 ? "" : "s"} could not be matched to a province</Badge>}
      </div>
      <div className="mt-4 grid items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(220px,0.8fr)]">
        <div ref={mapRef} className="service-map relative min-h-80 overflow-hidden rounded-xl border" aria-label="Philippines Service province heatmap">
          <svg ref={svgRef} viewBox={provinceViewBoxString(mapView)} className={`block h-[30rem] w-full ${mapView.width < DEFAULT_PROVINCE_VIEWBOX.width ? dragging ? "cursor-grabbing" : "cursor-grab" : ""}`} role="img" aria-label="Completed Services by Philippine province" onPointerDown={onMapPointerDown} onPointerMove={onMapPointerMove} onPointerLeave={() => { if (!dragRef.current?.moved) setHoveredKey(null); }} onPointerUp={onMapPointerUp} onPointerCancel={onMapPointerUp} onClickCapture={event => { if (suppressClickRef.current) { event.preventDefault(); event.stopPropagation(); suppressClickRef.current = false; } }}>
            <defs>
              <filter id="service-province-glow" x="-20%" y="-20%" width="140%" height="140%" colorInterpolationFilters="sRGB">
                <feGaussianBlur in="SourceGraphic" stdDeviation="1.6" result="blur" />
                <feFlood floodColor="#38bdf8" floodOpacity="0.34" result="tint" />
                <feComposite in="tint" in2="blur" operator="in" result="softGlow" />
                <feMerge><feMergeNode in="softGlow" /><feMergeNode in="SourceGraphic" /></feMerge>
              </filter>
            </defs>
            <g className="service-map__sea-label" aria-hidden="true" pointerEvents="none" fontFamily="ui-sans-serif, system-ui, sans-serif" fontSize="13" fontStyle="italic" letterSpacing="2.8">
              <text x="205" y="500" textAnchor="middle">WEST PHILIPPINE SEA</text>
              <text x="745" y="510" textAnchor="middle">PHILIPPINE SEA</text>
              <text x="425" y="805" textAnchor="middle">SULU SEA</text>
              <text x="630" y="948" textAnchor="middle">CELEBES SEA</text>
            </g>
            <g>
            {provincePaths.map(feature => {
              const province = provinceData.provinces.get(feature.name);
              const count = province?.completedCount ?? 0;
              const highlighted = hoveredKey === feature.name || selectedKey === feature.name;
              return <path key={feature.key} d={feature.path} fillRule="evenodd" role="button" tabIndex={0}
                data-province-name={feature.name}
                aria-label={`${feature.name}: ${count} completed Service${count === 1 ? "" : "s"}`}
                aria-pressed={selectedKey === feature.name}
                className={`${mapView.width < DEFAULT_PROVINCE_VIEWBOX.width ? dragging ? "cursor-grabbing" : "cursor-grab" : "cursor-pointer"} transition-[fill,stroke,filter] duration-200 focus:outline-none focus-visible:stroke-cyan-200`}
                style={{ fill: serviceProvinceColor(count, highlighted), stroke: highlighted ? "var(--service-map-outline-active)" : count > 0 ? "var(--service-map-outline-served)" : "var(--service-map-outline)", filter: count > 0 || highlighted ? "url(#service-province-glow)" : undefined }}
                strokeWidth={highlighted ? 1.65 : count > 0 ? 0.95 : 0.72} vectorEffect="non-scaling-stroke" onClick={() => selectProvince(feature.name)}
                onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectProvince(feature.name); } }}
                onFocus={() => { setHoveredKey(feature.name); setTooltipPosition({ x: 8, y: 8 }); }}
                onBlur={() => setHoveredKey(null)}>
                <title>{feature.name}: {count} completed Service{count === 1 ? "" : "s"}</title>
              </path>;
            })}
            </g>
          </svg>
          <div className="service-map__controls absolute right-3 top-3 z-20 flex flex-col overflow-hidden rounded-lg border shadow-md backdrop-blur-sm" role="group" aria-label="Map zoom controls">
            <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => changeZoom("in")} className="flex h-9 w-9 items-center justify-center text-lg font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500">+</button>
            <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => changeZoom("out")} className="flex h-9 w-9 items-center justify-center border-t text-lg font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500">−</button>
            <button type="button" aria-label="Reset map view" title="Reset map view" onClick={() => setMapView({ ...DEFAULT_PROVINCE_VIEWBOX })} className="border-t px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500">Reset</button>
          </div>
          {hoveredProvince && <div className="service-map__tooltip pointer-events-none absolute z-10 min-w-36 rounded-lg border px-3 py-2 text-xs shadow-lg backdrop-blur-sm" style={{ left: tooltipPosition.x, top: tooltipPosition.y }} role="status"><strong className="block font-semibold">{hoveredProvince.name}</strong><p>{hoveredProvince.completedCount} Service{hoveredProvince.completedCount === 1 ? "" : "s"} · {hoveredProvince.clientCount} Client{hoveredProvince.clientCount === 1 ? "" : "s"}</p></div>}
          <div className="service-map__legend pointer-events-none absolute bottom-3 left-3 rounded-lg border px-3 py-2 text-[10px] shadow-lg backdrop-blur-sm">
            <p className="service-map__legend-title mb-1.5 text-[9px] font-semibold tracking-[0.18em]">SERVICE COUNT</p>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">{([ ["0", 0], ["1", 1], ["2–3", 2], ["4–6", 4], ["7+", 7] ] as const).map(([label, count]) => <span key={label} className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm ring-1 ring-white/15" style={{ backgroundColor: serviceProvinceColor(count) }} />{label}</span>)}</div>
          </div>
        </div>
        <div className="min-w-0 self-start h-fit max-h-[30rem] overflow-y-auto rounded-xl border border-slate-200 p-4">
          {selectedProvince ? <>
            <h4 className="font-semibold text-slate-900">{selectedProvince.name}</h4>
            <p className="mt-1 text-sm text-slate-600">{selectedProvince.completedCount} completed Service{selectedProvince.completedCount === 1 ? "" : "s"} · {selectedProvince.clientCount} Client{selectedProvince.clientCount === 1 ? "" : "s"}</p>
            <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-400">Clients</p>
            <ul className="mt-1 space-y-1">{rankServices(selectedProvince.completedEvents, "client").map(row => <li key={row.key}><button type="button" className={`flex w-full items-start justify-between gap-2 rounded px-1 py-1 text-left text-sm hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${selectedClientKey === row.key ? "bg-brand-50 text-brand-700" : "text-slate-700"}`} onClick={() => { selectClient(row.key); onOpenResults(`${selectedProvince.name} — ${row.label}`, provinceClientEvents(selectedProvince, row.key)); }}><span className="min-w-0 break-words">{row.label}</span><span className="shrink-0">{row.count} Service{row.count === 1 ? "" : "s"}</span></button></li>)}</ul>
            <Button size="sm" variant="secondary" className="mt-4" onClick={() => onOpenResults(`${selectedProvince.name} Services`, selectedProvince.events)}>View Services</Button>
            {selectedClientKey && <Button size="sm" variant="secondary" className="mt-4" onClick={() => { setSelectedClientKey(null); onViewRecords(selectedProvince.events.map(event => event.id)); }}>View all {selectedProvince.name} Services</Button>}
            <Button size="sm" variant="ghost" className="mt-3" onClick={() => { setSelectedKey(null); setSelectedClientKey(null); onViewRecords(null); }}>Clear province selection</Button>
          </> : <p className="text-sm text-slate-500">Select a province to inspect its completed Services and clients.</p>}
        </div>
      </div>
      <div ref={attributionRef} className="relative mt-2 flex justify-end">
        <button type="button" aria-expanded={attributionOpen} aria-controls="service-map-attribution" onClick={() => setAttributionOpen(value => !value)} className="inline-flex items-center gap-1 text-xs text-slate-500 underline decoration-slate-300 underline-offset-2 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
          <Info className="h-3.5 w-3.5" aria-hidden="true" /> Map attribution
        </button>
        {attributionOpen && <div id="service-map-attribution" role="dialog" aria-label="Map attribution" className="absolute bottom-full right-0 z-30 mb-2 w-[min(22rem,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white p-3 text-xs leading-relaxed text-slate-600 shadow-xl">
          <p>Philippines ADM2 boundaries (2020): <a href="https://www.geoboundaries.org/api/current/gbOpen/PHL/ADM2/" target="_blank" rel="noreferrer" className="font-medium text-brand-700 underline">geoBoundaries</a>, boundary ID PHL-ADM2-2640588.</p>
          <p className="mt-2">Original data from NAMRIA and the Philippine Statistics Authority via OCHA Philippines. Licensed under <a href="https://creativecommons.org/licenses/by/3.0/igo/" target="_blank" rel="noreferrer" className="font-medium text-brand-700 underline">CC BY 3.0 IGO</a>.</p>
          <p className="mt-2">Source: simplifiedGeometryGeoJSON from <a href="https://github.com/wmgeolab/geoBoundaries" target="_blank" rel="noreferrer" className="font-medium text-brand-700 underline">wmgeolab/geoBoundaries</a> at commit 41af8f1. Simplified with 0.008-degree line tolerance; all 87 features and names retained. Display visualization only, not authoritative current boundaries.</p>
        </div>}
      </div>
    </Card>
  </section>;
}
