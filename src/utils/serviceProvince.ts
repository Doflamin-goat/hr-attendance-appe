import type { ServiceEvent } from "../services/serviceService";

export type ProvinceServices = {
  name: string;
  events: ServiceEvent[];
  completedEvents: ServiceEvent[];
  completedCount: number;
  clientCount: number;
};

const normalize = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const ncrCities = new Set([
  "caloocan", "las pinas", "makati", "malabon", "mandaluyong", "manila", "marikina",
  "muntinlupa", "navotas", "paranaque", "pasay", "pasig", "pateros", "quezon city",
  "san juan", "taguig", "valenzuela",
]);
const caviteCities = new Set(["tagaytay", "tagaytay city"]);

export const MIN_PROVINCE_ZOOM = 1;
export const MAX_PROVINCE_ZOOM = 5;
export const provinceZoomScale = (current: number, direction: "in" | "out") => direction === "in"
  ? Math.min(MAX_PROVINCE_ZOOM, Number((current * 1.5).toFixed(3)))
  : Math.max(MIN_PROVINCE_ZOOM, Number((current / 1.5).toFixed(3)));
export type ProvinceViewBox = { x: number; y: number; width: number; height: number };
export type ProvinceMapBounds = { left: number; top: number; right: number; bottom: number };
export const DEFAULT_PROVINCE_VIEWBOX: ProvinceViewBox = { x: 100, y: 0, width: 800, height: 1000 };
export const provinceViewBoxString = (camera: ProvinceViewBox) => `${camera.x} ${camera.y} ${camera.width} ${camera.height}`;

export function serviceProvinceColor(count: number, highlighted = false): string {
  const bucket = count <= 0 ? "zero" : count === 1 ? "one" : count <= 3 ? "few" : count <= 6 ? "several" : "many";
  return `var(--service-map-province-${bucket}${highlighted ? "-active" : ""})`;
}

export function clampProvinceViewBox(camera: ProvinceViewBox, bounds: ProvinceMapBounds): ProvinceViewBox {
  if (camera.width >= DEFAULT_PROVINCE_VIEWBOX.width) return { ...DEFAULT_PROVINCE_VIEWBOX };
  const paddingX = camera.width * 0.1, paddingY = camera.height * 0.1;
  return { ...camera,
    x: Math.max(bounds.left - camera.width / 2 - paddingX, Math.min(bounds.right - camera.width / 2 + paddingX, camera.x)),
    y: Math.max(bounds.top - camera.height / 2 - paddingY, Math.min(bounds.bottom - camera.height / 2 + paddingY, camera.y)) };
}

/** Account for SVG's centered letterboxing, so the world point below the cursor stays put. */
export function zoomProvinceViewBox(camera: ProvinceViewBox, direction: "in" | "out", viewportWidth: number, viewportHeight: number,
  bounds: ProvinceMapBounds, pointerX = viewportWidth / 2, pointerY = viewportHeight / 2): ProvinceViewBox {
  if (viewportWidth <= 0 || viewportHeight <= 0) return camera;
  const zoom = provinceZoomScale(DEFAULT_PROVINCE_VIEWBOX.width / camera.width, direction);
  const width = DEFAULT_PROVINCE_VIEWBOX.width / zoom, height = DEFAULT_PROVINCE_VIEWBOX.height / zoom;
  const scale = Math.min(viewportWidth / camera.width, viewportHeight / camera.height);
  const renderedWidth = camera.width * scale, renderedHeight = camera.height * scale;
  const rx = (pointerX - (viewportWidth - renderedWidth) / 2) / renderedWidth;
  const ry = (pointerY - (viewportHeight - renderedHeight) / 2) / renderedHeight;
  return clampProvinceViewBox({ x: camera.x + rx * (camera.width - width), y: camera.y + ry * (camera.height - height), width, height }, bounds);
}

export function panProvinceViewBox(camera: ProvinceViewBox, dxPixels: number, dyPixels: number,
  viewportWidth: number, viewportHeight: number, bounds: ProvinceMapBounds): ProvinceViewBox {
  if (viewportWidth <= 0 || viewportHeight <= 0 || camera.width >= DEFAULT_PROVINCE_VIEWBOX.width) return camera;
  const scale = Math.min(viewportWidth / camera.width, viewportHeight / camera.height);
  return clampProvinceViewBox({ ...camera, x: camera.x - dxPixels / scale, y: camera.y - dyPixels / scale }, bounds);
}

export const provinceBoundaryName = (name: string) => name.startsWith("NCR,") ? "Metro Manila" : name;

export function matchServiceProvince(location: string, boundaryNames: readonly string[]): string | null {
  const names = new Map(boundaryNames.map(name => [normalize(name), name]));
  const explicitProvinces = new Set<string>();
  const ncrMatches = new Set<string>();
  const parts = location.split(",").map(normalize);
  if (parts.some(part => caviteCities.has(part)) && names.has("cavite")) return names.get("cavite")!;
  for (const value of parts) {
    const province = names.get(value) ?? names.get(value.replace(/^province of /, "").replace(/ province$/, ""));
    if (province) explicitProvinces.add(province);
    else if (names.has("metro manila") && (value === "ncr" || value === "national capital region" || ncrCities.has(value.replace(/^city of /, "")))) ncrMatches.add("Metro Manila");
  }
  if (explicitProvinces.size > 0) return explicitProvinces.size === 1 ? [...explicitProvinces][0] : null;
  return ncrMatches.size === 1 ? [...ncrMatches][0] : null;
}

export function aggregateProvinceServices(events: ServiceEvent[], boundaryNames: readonly string[]) {
  const provinces = new Map<string, ProvinceServices>();
  for (const name of boundaryNames) provinces.set(name, { name, events: [], completedEvents: [], completedCount: 0, clientCount: 0 });
  let unmapped = 0;
  for (const event of events) {
    const name = matchServiceProvince(event.location, boundaryNames);
    const province = name ? provinces.get(name) : undefined;
    if (!province) {
      if (event.status === "completed") unmapped++;
      continue;
    }
    province.events.push(event);
    if (event.status === "completed") province.completedEvents.push(event);
  }
  for (const province of provinces.values()) {
    province.completedCount = province.completedEvents.length;
    province.clientCount = new Set(province.completedEvents.map(event => event.client.trim().toLocaleLowerCase()).filter(Boolean)).size;
  }
  return { provinces, unmapped };
}

export function provinceClientEvents(province: ProvinceServices, clientKey: string): ServiceEvent[] {
  return province.events.filter(event => (event.client.trim() || "Not recorded").toLocaleLowerCase() === clientKey);
}
