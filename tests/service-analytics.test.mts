import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { aggregateServiceAnalytics, clientServiceHistory, employeeServiceHistory, filterServiceRecords, rankServices } from "../src/utils/serviceAnalytics.ts";
import { aggregateProvinceServices, clampProvinceViewBox, DEFAULT_PROVINCE_VIEWBOX, matchServiceProvince, panProvinceViewBox, provinceBoundaryName, provinceClientEvents, provinceViewBoxString, provinceZoomScale, serviceProvinceColor, zoomProvinceViewBox } from "../src/utils/serviceProvince.ts";
import type { ServiceEvent } from "../src/services/serviceService.ts";

const event = (id: string, status: ServiceEvent["status"], overrides: Partial<ServiceEvent> = {}): ServiceEvent => ({
  id, status, workspace: "APP", serviceRef: `SR-${id}`, serviceStart: "2026-10-15T00:00:00Z", serviceEnd: null,
  client: "Client A", location: "Tagaytay City", purpose: "Maintenance", remarks: "", requestedBy: "", authorizedBy: "", approvedBy: "",
  employeeIds: ["e1"], createdAt: "", updatedAt: "", ...overrides,
});
const provinceGeoJson = JSON.parse(readFileSync(new URL("../src/assets/philippines-provinces.geojson", import.meta.url), "utf8"));
const provinceNames = [...new Set(provinceGeoJson.features.map((feature: { properties: { name: string } }) => provinceBoundaryName(feature.properties.name)))];
const projectedBounds = (() => {
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const feature of provinceGeoJson.features as Array<{ geometry: { type: string; coordinates: unknown } }>) {
    const polygons = feature.geometry.type === "Polygon" ? [feature.geometry.coordinates as number[][][]] : feature.geometry.coordinates as number[][][][];
    for (const polygon of polygons) for (const ring of polygon) for (const [longitude, latitude] of ring) {
      const x = 175 + (longitude - 116) / 11.5 * 650;
      const y = 50 + (21.5 - latitude) / 17 * 900;
      bounds.left = Math.min(bounds.left, x); bounds.right = Math.max(bounds.right, x);
      bounds.top = Math.min(bounds.top, y); bounds.bottom = Math.max(bounds.bottom, y);
    }
  }
  return bounds;
})();
test("KPIs separate completed, active and cancelled Services", () => {
  const result = aggregateServiceAnalytics([event("1", "completed"), event("2", "in_service"), event("3", "cancelled")]);
  assert.deepEqual([result.total, result.completed, result.active, result.cancelled], [3, 1, 1, 1]);
});

test("restoring a cancelled Service changes its status KPI without changing Total", () => {
  const cancelled = event("6", "cancelled", { location: "Tagaytay, Philippines", client: "Spring Field Hotel" });
  const other = event("7", "completed", { location: "Rizal" });
  const before = aggregateServiceAnalytics([cancelled, other]);
  const completed = { ...cancelled, status: "completed" as const };
  const after = aggregateServiceAnalytics([completed, other]);
  assert.deepEqual([before.total, before.completed, before.active, before.cancelled], [2, 1, 0, 1]);
  assert.deepEqual([after.total, after.completed, after.active, after.cancelled], [2, 2, 0, 0]);
  assert.equal(aggregateProvinceServices([completed, other], provinceNames).provinces.get("Cavite")?.completedCount, 1);
  const active = aggregateServiceAnalytics([{ ...cancelled, status: "in_service" }, other]);
  assert.deepEqual([active.total, active.completed, active.active, active.cancelled], [2, 1, 1, 0]);
});

test("employees count each completed Service once; cancelled assignments do not rank", () => {
  const result = aggregateServiceAnalytics([event("1", "completed", { employeeIds: ["e1", "e1", "e2"] }), event("2", "completed", { employeeIds: ["e1"] }), event("3", "cancelled", { employeeIds: ["e2"] })]);
  assert.deepEqual(result.employees.map(row => [row.key, row.count]), [["e1", 2], ["e2", 1]]);
});

test("client ranking counts completed Service events", () => {
  const result = aggregateServiceAnalytics([event("1", "completed"), event("2", "completed", { client: "client a", purpose: "Installation" }), event("3", "completed", { client: "Client B", location: "Rizal" })]);
  assert.deepEqual(result.clients.map(row => row.count), [2, 1]);
});

test("explicit provinces, Tagaytay aliases, and unambiguous NCR cities match without coordinates", () => {
  assert.equal(matchServiceProvince("Cainta, Rizal", provinceNames), "Rizal");
  assert.equal(matchServiceProvince("San Mateo, Rizal", provinceNames), "Rizal");
  assert.equal(matchServiceProvince("Mexico, Pampanga", provinceNames), "Pampanga");
  assert.equal(matchServiceProvince("Maypajo, Caloocan", provinceNames), "Metro Manila");
  assert.equal(matchServiceProvince("San Juan, La Union", provinceNames), "La Union");
  assert.equal(matchServiceProvince("Tagaytay, Philippines", provinceNames), "Cavite");
  assert.equal(matchServiceProvince("Tagaytay City", provinceNames), "Cavite");
  assert.equal(matchServiceProvince("Tagaytay, Cavite", provinceNames), "Cavite");
  assert.equal(matchServiceProvince("Tagaytay City, Cavite", provinceNames), "Cavite");
  assert.equal(matchServiceProvince("Tagaytay City, Philippines", provinceNames), "Cavite");
  assert.equal(matchServiceProvince("Unlisted City, Philippines", provinceNames), null);
  assert.equal(matchServiceProvince("Rizal, Pampanga", provinceNames), null);
});

test("local province GeoJSON includes polygons for the named areas and NCR districts", () => {
  assert.equal(provinceGeoJson.type, "FeatureCollection");
  assert.equal(provinceGeoJson.features.length, 87);
  assert.ok(provinceNames.includes("Rizal"));
  assert.ok(provinceNames.includes("Pampanga"));
  assert.ok(provinceNames.includes("Metro Manila"));
  assert.ok(provinceGeoJson.features.every((feature: { geometry: { type: string } }) => feature.geometry.type === "Polygon" || feature.geometry.type === "MultiPolygon"));
});

test("province heatmap counts completed Services and unique clients; cancelled Services do not add color", () => {
  const data = aggregateProvinceServices([
    event("1", "completed", { location: "Cainta, Rizal", client: "J3 - Puregold" }),
    event("2", "completed", { location: "San Mateo, Rizal", client: "j3 - puregold" }),
    event("3", "completed", { location: "Mexico, Pampanga", client: "Client B" }),
    event("4", "cancelled", { location: "Rizal", client: "Client C" }),
    event("5", "completed", { location: "Unknown", client: "Client D" }),
  ], provinceNames);
  const rizal = data.provinces.get("Rizal")!;
  assert.equal(rizal.completedCount, 2);
  assert.equal(rizal.clientCount, 1);
  assert.equal(rizal.events.length, 3);
  assert.deepEqual(rankServices(rizal.completedEvents, "client").map(row => row.count), [2]);
  assert.equal(data.provinces.get("Pampanga")?.completedCount, 1);
  assert.equal(data.provinces.get("Cavite")?.completedCount, 0);
  assert.equal(data.unmapped, 1);
});

test("SR-0005 Tagaytay Service maps to Cavite and appears in its client details", () => {
  const sr0005 = event("5", "completed", { serviceRef: "SR-0005", location: "Tagaytay, Philippines", client: "Spring Field Hotel" });
  const data = aggregateProvinceServices([sr0005], provinceNames);
  const cavite = data.provinces.get("Cavite")!;
  assert.equal(data.unmapped, 0);
  assert.equal(cavite.completedCount, 1);
  assert.deepEqual(provinceClientEvents(cavite, "spring field hotel").map(row => row.serviceRef), ["SR-0005"]);
  assert.deepEqual(rankServices(cavite.completedEvents, "client").map(row => row.label), ["Spring Field Hotel"]);
  assert.deepEqual(filterServiceRecords([sr0005], "completed", cavite.events.map(row => row.id)).map(row => row.serviceRef), ["SR-0005"]);
});

test("map heatmap uses graduated navy-to-cyan service colors with brighter hover/selection", () => {
  assert.deepEqual([0, 1, 2, 4, 7].map(count => serviceProvinceColor(count)), [
    "var(--service-map-province-zero)", "var(--service-map-province-one)", "var(--service-map-province-few)",
    "var(--service-map-province-several)", "var(--service-map-province-many)",
  ]);
  assert.equal(serviceProvinceColor(0, true), "var(--service-map-province-zero-active)");
  assert.equal(serviceProvinceColor(1, true), "var(--service-map-province-one-active)");
  assert.equal(serviceProvinceColor(7, true), "var(--service-map-province-many-active)");
  assert.notEqual(serviceProvinceColor(0), serviceProvinceColor(1));
  assert.notEqual(serviceProvinceColor(1), serviceProvinceColor(3));
  assert.notEqual(serviceProvinceColor(3), serviceProvinceColor(4));
  assert.notEqual(serviceProvinceColor(4), serviceProvinceColor(7));
});

test("map theme variables switch immediately between light and dark palettes", () => {
  const styles = readFileSync(new URL("../src/components/service-map.css", import.meta.url), "utf8");
  assert.match(styles, /\.service-map\s*\{[\s\S]*--service-map-ocean-center:\s*#f5f9fd/);
  assert.match(styles, /\.dark \.service-map\s*\{[\s\S]*--service-map-ocean-center:\s*#17345a/);
  assert.match(styles, /--service-map-border:\s*#cbd8e5/);
  assert.match(styles, /\.dark \.service-map\s*\{[\s\S]*--service-map-border:\s*#26364d/);
  assert.match(styles, /--service-map-sea-label:\s*#496987/);
  assert.match(styles, /--service-map-sea-label:\s*#9db5d3/);
  assert.match(styles, /--service-map-province-zero:\s*#dbe7f2/);
  assert.match(styles, /--service-map-province-zero:\s*#101d34/);
  assert.doesNotMatch(styles, /border:\s*(?:#fff|white)\b/i);
});

test("sea labels are readable and decorative; hover tooltip works without click", () => {
  const component = readFileSync(new URL("../src/components/ServiceAnalytics.tsx", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../src/components/service-map.css", import.meta.url), "utf8");
  for (const sea of ["WEST PHILIPPINE SEA", "PHILIPPINE SEA", "SULU SEA", "CELEBES SEA"]) assert.ok(component.includes(sea));
  assert.match(component, /<g className="service-map__sea-label" aria-hidden="true" pointerEvents="none"[^>]*>[\s\S]*?WEST PHILIPPINE SEA[\s\S]*?PHILIPPINE SEA[\s\S]*?SULU SEA[\s\S]*?CELEBES SEA/);
  assert.match(component, /fill: serviceProvinceColor\(count, highlighted\)/);
  assert.match(component, /data-province-name=\{feature.name\}/);
  assert.match(component, /event\.target\.closest<SVGPathElement>\("\[data-province-name\]"\)/);
  assert.match(component, /onPointerLeave=\{\(\) => \{ if \(!dragRef\.current\?\.moved\) setHoveredKey\(null\); \}\}/);
  assert.match(component, /<div className="service-map__tooltip pointer-events-none/);
  assert.match(styles, /\.service-map__sea-label\s*\{[\s\S]*opacity:\s*0\.88/);
  assert.match(component, /<g className="service-map__sea-label" aria-hidden="true" pointerEvents="none"/);
  assert.doesNotMatch(component, /onPointerEnter=\{\(\) => setHoveredKey\(feature\.name\)\}/);
  assert.match(component, /onClick=\{\(\) => selectProvince\(feature.name\)\}/);
  assert.match(component, /url\(#service-province-glow\)/);
});

test("viewBox zoom controls and Reset use one camera", () => {
  const zoomedIn = provinceZoomScale(1, "in");
  assert.ok(zoomedIn > 1);
  assert.equal(provinceZoomScale(zoomedIn, "out"), 1);
  assert.equal(provinceZoomScale(5, "in"), 5);
  const camera = zoomProvinceViewBox(DEFAULT_PROVINCE_VIEWBOX, "in", 620, 480, projectedBounds);
  assert.ok(camera.width < DEFAULT_PROVINCE_VIEWBOX.width);
  assert.ok(camera.height < DEFAULT_PROVINCE_VIEWBOX.height);
  assert.equal(provinceViewBoxString(DEFAULT_PROVINCE_VIEWBOX), "100 0 800 1000");
  const component = readFileSync(new URL("../src/components/ServiceAnalytics.tsx", import.meta.url), "utf8");
  assert.match(component, /aria-label="Zoom in"/);
  assert.match(component, /aria-label="Zoom out"/);
  assert.match(component, /aria-label="Reset map view"/);
  assert.match(component, /viewBox=\{provinceViewBoxString\(mapView\)\}/);
  assert.match(component, /setMapView\(\{ \.\.\.DEFAULT_PROVINCE_VIEWBOX \}\)/);
  assert.doesNotMatch(component, /provinceMapTransform|transformBox|transformOrigin/);
});

test("Ctrl-wheel zoom preserves the world point under the cursor, including SVG letterboxing", () => {
  const width = 620, height = 480, pointerX = 310, pointerY = 45;
  const worldAt = (camera: typeof DEFAULT_PROVINCE_VIEWBOX) => {
    const scale = Math.min(width / camera.width, height / camera.height);
    const drawnWidth = camera.width * scale, drawnHeight = camera.height * scale;
    return {
      x: camera.x + (pointerX - (width - drawnWidth) / 2) / drawnWidth * camera.width,
      y: camera.y + (pointerY - (height - drawnHeight) / 2) / drawnHeight * camera.height,
    };
  };
  let camera = DEFAULT_PROVINCE_VIEWBOX;
  for (let i = 0; i < 4; i++) {
    const before = worldAt(camera);
    camera = zoomProvinceViewBox(camera, "in", width, height, projectedBounds, pointerX, pointerY);
    const after = worldAt(camera);
    assert.ok(Math.abs(before.x - after.x) < 0.001);
    assert.ok(Math.abs(before.y - after.y) < 0.001);
  }
});

test("one high-zoom view can pan to Batanes, Palawan, southern Mindanao and the east", () => {
  const width = 620, height = 480;
  let camera = DEFAULT_PROVINCE_VIEWBOX;
  for (let i = 0; i < 4; i++) camera = zoomProvinceViewBox(camera, "in", width, height, projectedBounds);
  const northWest = panProvinceViewBox(camera, 10000, 10000, width, height, projectedBounds);
  assert.ok(northWest.x <= projectedBounds.left - camera.width / 2);
  assert.ok(northWest.y <= projectedBounds.top - camera.height / 2);
  const southEast = panProvinceViewBox(northWest, -10000, -10000, width, height, projectedBounds);
  assert.ok(southEast.x >= projectedBounds.right - camera.width / 2);
  assert.ok(southEast.y >= projectedBounds.bottom - camera.height / 2);
  assert.ok(southEast.x > northWest.x && southEast.y > northWest.y);
  assert.deepEqual(clampProvinceViewBox(DEFAULT_PROVINCE_VIEWBOX, projectedBounds), DEFAULT_PROVINCE_VIEWBOX);
  assert.equal(provinceViewBoxString(DEFAULT_PROVINCE_VIEWBOX), "100 0 800 1000");
});

test("province and client selections combine with KPI filtering and reset cleanly", () => {
  const records = [
    event("1", "completed", { location: "Cainta, Rizal", client: "J3 - Puregold" }),
    event("2", "in_service", { location: "Rizal", client: "J3 - Puregold" }),
    event("3", "cancelled", { location: "Rizal", client: "Other" }),
    event("4", "completed", { location: "Pampanga", client: "J3 - Puregold" }),
  ];
  const rizal = aggregateProvinceServices(records, provinceNames).provinces.get("Rizal")!;
  const provinceIds = rizal.events.map(row => row.id);
  assert.deepEqual(filterServiceRecords(records, "completed", provinceIds).map(row => row.id), ["1"]);
  assert.deepEqual(filterServiceRecords(records, "all", provinceIds).map(row => row.id), ["1", "2", "3"]);
  const clientIds = provinceClientEvents(rizal, "j3 - puregold").map(row => row.id);
  assert.deepEqual(filterServiceRecords(records, "all", clientIds).map(row => row.id), ["1", "2"]);
  assert.deepEqual(filterServiceRecords(records, "all", null).map(row => row.id), ["1", "2", "3", "4"]);
});

test("province hover, selection, client actions, and reset remain wired at every zoom level", () => {
  const component = readFileSync(new URL("../src/components/ServiceAnalytics.tsx", import.meta.url), "utf8");
  assert.match(component, /event\.target\.closest<SVGPathElement>\("\[data-province-name\]"\)/);
  assert.match(component, /hoveredProvince\.completedCount/);
  assert.match(component, /onClick=\{\(\) => selectProvince\(feature.name\)\}/);
  assert.match(component, /selectClient\(row.key\); onOpenResults/);
  assert.match(component, /View all \{selectedProvince.name\} Services/);
  assert.match(component, /onViewRecords\(null\)/);
  assert.match(component, /viewBox=\{provinceViewBoxString\(mapView\)\}/);
});

test("analytics has no date/status controls or removed ranking cards", () => {
  const component = readFileSync(new URL("../src/components/ServiceAnalytics.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(component, /Date range|Status filter|Services by Type|Top Service Locations/);
  assert.match(component, /Top Employees by Services/);
  assert.match(component, /Most Serviced Clients/);
  assert.match(component, /Service Distribution/);
});

test("analytics rankings use completed records without removed filters", () => {
  const result = aggregateServiceAnalytics([event("1", "completed"), event("2", "in_service"), event("3", "cancelled")]);
  assert.equal(result.employees.length, 1);
  assert.equal(result.clients.length, 1);
});

test("service map attribution is compact and province results size to content", () => {
  const component = readFileSync(new URL("../src/components/ServiceAnalytics.tsx", import.meta.url), "utf8");
  assert.match(component, /Map attribution/);
  assert.match(component, /Info className="h-3\.5 w-3\.5"/);
  assert.match(component, /geoBoundaries/);
  assert.match(component, /NAMRIA and the Philippine Statistics Authority via OCHA Philippines/);
  assert.match(component, /creativecommons\.org\/licenses\/by\/3\.0\/igo/);
  assert.match(component, /0\.008-degree line tolerance/);
  assert.match(component, /all 87 features and names retained/);
  assert.match(component, /grid items-start gap-4 lg:grid-cols/);
  assert.match(component, /self-start h-fit max-h-\[30rem\] overflow-y-auto/);
  assert.match(component, /View Services/);
  assert.match(component, /Clear province selection/);
});

test("Total Services filter returns all supported Service statuses", () => {
  const records = [event("1", "completed"), event("2", "in_service"), event("3", "cancelled")];
  assert.deepEqual(filterServiceRecords(records, "all").map(row => row.id), ["1", "2", "3"]);
});

test("each status KPI filters the existing records by its supported status", () => {
  const records = [event("1", "completed"), event("2", "in_service"), event("3", "cancelled")];
  assert.deepEqual(filterServiceRecords(records, "completed").map(row => row.id), ["1"]);
  assert.deepEqual(filterServiceRecords(records, "in_service").map(row => row.id), ["2"]);
  assert.deepEqual(filterServiceRecords(records, "cancelled").map(row => row.id), ["3"]);
});

test("selecting another KPI replaces the prior status filter", () => {
  const records = [event("1", "completed"), event("2", "cancelled")];
  let selected: "all" | ServiceEvent["status"] = "completed";
  selected = "cancelled";
  assert.deepEqual(filterServiceRecords(records, selected).map(row => row.id), ["2"]);
  selected = "all";
  assert.deepEqual(filterServiceRecords(records, selected).map(row => row.id), ["1", "2"]);
});

test("KPI status combines with existing map record selection", () => {
  const records = [event("1", "completed"), event("2", "completed"), event("3", "cancelled")];
  assert.deepEqual(filterServiceRecords(records, "completed", ["2", "3"]).map(row => row.id), ["2"]);
});

test("KPI cards open result modals with keyboard button semantics", () => {
  const component = readFileSync(new URL("../src/components/ServiceAnalytics.tsx", import.meta.url), "utf8");
  assert.match(component, /<button key=\{label\} type="button" onClick=\{\(\) => onOpenResults\(title, filterServiceRecords\(events, filter/);
  assert.match(component, /focus-visible:ring-2 focus-visible:ring-brand-500/);
});

test("Ctrl-wheel and drag pan are isolated to the map and reset clears both offsets", () => {
  const component = readFileSync(new URL("../src/components/ServiceAnalytics.tsx", import.meta.url), "utf8");
  assert.match(component, /if \(!event.ctrlKey\) return;\s*event.preventDefault\(\)/);
  assert.match(component, /map.addEventListener\("wheel", onWheel, \{ passive: false \}\)/);
  assert.match(component, /mapView.width >= DEFAULT_PROVINCE_VIEWBOX.width/);
  assert.match(component, /setPointerCapture\(event.pointerId\)/);
  assert.match(component, /Math\.hypot\(event\.clientX - drag\.startX, event\.clientY - drag\.startY\) > 5/);
  assert.match(component, /onPointerDown=\{onMapPointerDown\} onPointerMove=\{onMapPointerMove\}/);
  assert.match(component, /setMapView\(\{ \.\.\.DEFAULT_PROVINCE_VIEWBOX \}\)/);
  assert.match(component, /suppressClickRef.current/);
  assert.match(component, /panProvinceViewBox\(previous, deltaX, deltaY/);
});

test("employee and client ranking modals contain each matching completed Service once", () => {
  const records = [
    event("1", "completed", { employeeIds: ["e1", "e1"], client: "Puregold" }),
    event("2", "completed", { employeeIds: ["e1"], client: "puregold" }),
    event("3", "in_service", { employeeIds: ["e1"], client: "Puregold" }),
    event("4", "completed", { employeeIds: ["e2"], client: "Other" }),
  ];
  assert.deepEqual(employeeServiceHistory(records, "e1").map(row => row.id), ["1", "2"]);
  assert.deepEqual(clientServiceHistory(records, "puregold").map(row => row.id), ["1", "2"]);
  assert.equal(rankServices(records.filter(row => row.status === "completed"), "employeeIds")[0].count, 2);
  assert.equal(aggregateServiceAnalytics(records).completed, 3);
});

test("analytics and New Service use overlays while reusing the Service record renderer", () => {
  const service = readFileSync(new URL("../src/pages/Service.tsx", import.meta.url), "utf8");
  const modal = readFileSync(new URL("../src/components/ServiceModal.tsx", import.meta.url), "utf8");
  assert.match(service, /form && \(canManage \|\| adminAuthorizationOnly\) && <ServiceModal title=\{editing \? "Edit Service" : "New Service"\}/);
  assert.match(service, /resultsView && <ServiceModal title=\{resultsView.title\}/);
  assert.match(service, /renderServiceRows\(resultsView.records\)/);
  assert.doesNotMatch(service, /renderServiceRows\(recordEvents\)/);
  assert.doesNotMatch(service, /Service Records<\/h2>/);
  assert.match(service, /setForm\(null\); setEditing\(null\)/);
  assert.match(service, /const \[latest\] = adminAuthorizationOnly \? \[await refresh\(\)\] : await Promise.all\(\[refresh\(\), refreshAttendanceData\(\)\]\)/);
  assert.match(modal, /document.body.style.overflow = "hidden"/);
  assert.match(modal, /event.key === "Escape"/);
  assert.match(modal, /event.key !== "Tab"/);
  assert.match(modal, /event.target === event.currentTarget/);
});

test("Service CRUD and Paid Rest code remain separate; applied migration hashes are unchanged", () => {
  const service = readFileSync(new URL("../src/pages/Service.tsx", import.meta.url), "utf8");
  assert.match(service, /<ServiceAnalytics events=\{events\}/);
  assert.match(service, /createServiceEvent\(form\)/);
  assert.match(service, /updateServiceEvent\(editing\.id, form\)/);
  assert.doesNotMatch(service, /createPaidRestRecords|cancelPaidRestGroup/);
  const hash = (name: string) => createHash("sha256").update(readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url))).digest("hex").toUpperCase();
  assert.equal(hash("069_paid_rest.sql"), "C4C5CA943E98E1EAD83E075B378538FD3B9832D56118C0DD41147B2777B91BA5");
  assert.equal(hash("070_paid_rest_attendance_classification.sql"), "474B1651AB51EFD75C6E2199BB30BE51F526147F156AA214B174324937F937F4");
  assert.equal(hash("071_paid_rest_halfday_reconciliation.sql"), "B690E4E03288B5A45002D7E461220848FFE149DDF964848D9473279FF22DC202");
  assert.equal(hash("072_paid_rest_cancel_and_display.sql"), "2E65FB5DF217268E18B95695F289547FF2712F05226764901AD729EA193E76AF");
});
