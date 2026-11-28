import L from '../lib/leafletGlobal';
import 'leaflet.markercluster';
import { useEffect, useRef } from 'react';
import { Circle, MapContainer, Marker, TileLayer, Tooltip, useMap } from 'react-leaflet';
import type { GolfSummary } from '../../shared/types';
import { useI18n } from '../i18n';
import type { Origin } from '../state/search';

const EUROPE: L.LatLngExpression = [44.5, 2];
const FLAG_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 21V4l10 4-10 4"/></svg>';

export interface Insets {
  top: number;
  bottom: number;
  left: number;
  right?: number;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function pillIcon(label: string | null, selected: boolean, demo: boolean) {
  return L.divIcon({
    className: 'price-marker',
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    html: `<div class="price-pill${selected ? ' is-selected' : ''}${demo ? ' is-demo' : ''}">${label ? esc(label) : FLAG_SVG}</div>`,
  });
}

/** Une carte masquée (taille nulle) ne peut pas calculer de cadrage : Leaflet renverrait des coordonnées NaN */
const hasSize = (map: L.Map) => {
  const s = map.getSize();
  return s.x > 0 && s.y > 0;
};

/** Cadrage exact sur le cercle du rayon de recherche autour du point de départ (recadré quand le rayon change). */
function FitToRadius({ origin, radiusKm, insets, hint }: { origin: Origin | null; radiusKm: number; insets: Insets; hint: { lat: number; lon: number } | null }) {
  const map = useMap();
  // insets : recadre la carte quand le tiroir mobile ou les panneaux desktop changent
  const key = origin
    ? `${origin.lat},${origin.lon},${radiusKm},${insets.left},${insets.right ?? 0},${insets.bottom}`
    : hint
      ? `hint:${hint.lat},${hint.lon}`
      : 'none';
  const last = useRef('');
  useEffect(() => {
    const run = () => {
      if (key === last.current || key === 'none' || !hasSize(map)) return;
      last.current = key;
      if (!origin && hint) return void map.flyTo([hint.lat, hint.lon], 10, { duration: 0.9 });
      if (!origin) return;
      // Boîte englobant le cercle : diamètre = 2 × rayon
      const bounds = L.latLng(origin.lat, origin.lon).toBounds(radiusKm * 2000);
      map.flyToBounds(bounds, {
        paddingTopLeft: [insets.left + 16, insets.top + 16],
        paddingBottomRight: [(insets.right ?? 0) + 16, insets.bottom + 16],
        duration: 0.9,
      });
    };
    run();
    // Carte masquée au moment du changement : cadrage dès qu'elle retrouve une taille
    map.on('resize', run);
    return () => {
      map.off('resize', run);
    };
  }, [key, origin, radiusKm, map, insets, hint]);
  return null;
}

/** Attribution OSM en haut à droite (le tiroir mobile masque le bas de la carte) */
function AttributionTop() {
  const map = useMap();
  useEffect(() => {
    const c = L.control.attribution({ position: 'topright', prefix: false }).addTo(map);
    return () => {
      c.remove();
    };
  }, [map]);
  return null;
}

/** Écran 3 : zoom fluide sur le golf choisi, en évitant les panneaux */
function FocusGolf({ golf, insets }: { golf: GolfSummary | null; insets: Insets }) {
  const map = useMap();
  const done = useRef('');
  useEffect(() => {
    // Recadrage aussi quand les panneaux changent (passage mobile ↔ ordinateur)
    const key = golf ? `${golf.id}|${insets.left}|${insets.right}|${insets.bottom}` : '';
    const run = () => {
      if (!golf || done.current === key || !hasSize(map)) return;
      done.current = key;
      const d = 0.01;
      map.flyToBounds(
        [
          [golf.lat - d, golf.lon - d],
          [golf.lat + d, golf.lon + d],
        ],
        { paddingTopLeft: [insets.left + 40, insets.top + 40], paddingBottomRight: [(insets.right ?? 0) + 40, insets.bottom + 40], maxZoom: 14, duration: 0.8 },
      );
    };
    run();
    map.on('resize', run);
    return () => {
      map.off('resize', run);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [golf?.id, map, insets.left, insets.right, insets.bottom]);
  return null;
}

function AutoResize() {
  const map = useMap();
  useEffect(() => {
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, [map]);
  return null;
}

/** Marqueurs « pastille de prix » regroupés en grappes, gérés hors du rendu React pour la fluidité. */
function GolfMarkers({
  golfs,
  selectedId,
  onSelect,
  labelFor,
  unnamedLabel,
  insets,
  highlightId,
  follow,
}: {
  golfs: GolfSummary[];
  highlightId: string | null;
  /** Amener le golf sélectionné à l'écran (désactivé quand un autre composant cadre la carte) */
  follow: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  labelFor: (g: GolfSummary) => string | null;
  unnamedLabel: string;
  insets: Insets;
}) {
  const map = useMap();
  const group = useRef<L.MarkerClusterGroup | null>(null);
  const markers = useRef(new Map<string, { m: L.Marker; g: GolfSummary; label: string | null }>());
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const selectedRef = useRef(selectedId);
  const insetsRef = useRef(insets);
  insetsRef.current = insets;
  const highlightRef = useRef<string | null>(null);

  useEffect(() => {
    const g = L.markerClusterGroup({
      showCoverageOnHover: false,
      // Sans animation de regroupement : remplacer les marqueurs pendant un zoom faisait planter la librairie
      animate: false,
      zoomToBoundsOnClick: false,
      // Petite carte sur mobile : regroupement plus serré pour garder les golfs distincts
      maxClusterRadius: window.innerWidth < 1024 ? 34 : 52,
      spiderfyDistanceMultiplier: 1.6,
      iconCreateFunction: (c) =>
        L.divIcon({ html: `<div>${c.getChildCount()}</div>`, className: 'glass-cluster', iconSize: [44, 44] }),
    });
    // Zoom sur une grappe en tenant compte des zones masquées par l'interface
    g.on('clusterclick', (e) => {
      const c = (e as unknown as { layer: L.MarkerCluster }).layer;
      const ins = insetsRef.current;
      if (!hasSize(map)) return;
      if (map.getZoom() >= map.getMaxZoom() - 1) return c.spiderfy();
      map.flyToBounds(c.getBounds(), {
        paddingTopLeft: [ins.left + 40, ins.top + 40],
        paddingBottomRight: [(ins.right ?? 0) + 40, ins.bottom + 40],
        maxZoom: 16,
        duration: 0.6,
      });
    });
    map.addLayer(g);
    group.current = g;
    return () => {
      map.removeLayer(g);
    };
  }, [map]);

  useEffect(() => {
    const g = group.current!;
    let cancelled = false;
    const apply = () => {
    if (cancelled) return;
    g.clearLayers();
    markers.current.clear();
    const list = golfs.map((golf) => {
      const name = golf.name || unnamedLabel;
      const label = labelFor(golf);
      const m = L.marker([golf.lat, golf.lon], {
        icon: pillIcon(label, golf.id === selectedRef.current, golf.isDemo),
        title: label ? `${name} · ${label}` : name,
        alt: name,
        keyboard: true,
        riseOnHover: true,
      });
      m.on('click', () => onSelectRef.current(golf.id));
      markers.current.set(golf.id, { m, g: golf, label });
      return m;
    });
    g.addLayers(list);
    };
    // Zoom en cours : on attend sa fin avant de remplacer les marqueurs
    if ((map as unknown as { _animatingZoom?: boolean })._animatingZoom) map.once('zoomend', apply);
    else apply();
    return () => {
      cancelled = true;
      map.off('zoomend', apply);
    };
  }, [golfs, labelFor, unnamedLabel, map]);

  useEffect(() => {
    const prev = selectedRef.current;
    selectedRef.current = selectedId;
    for (const id of [prev, selectedId]) {
      const e = id ? markers.current.get(id) : null;
      if (e) e.m.setIcon(pillIcon(e.label, id === selectedId, e.g.isDemo));
    }
    const sel = selectedId ? markers.current.get(selectedId) : null;
    // Sur l'écran d'invitation, c'est FocusGolf qui cadre : pas de second zoom concurrent
    // Retour depuis l'écran d'invitation (même golf) : FitToRadius recadre sur le cercle, pas de zoom concurrent
    if (sel && follow && prev !== selectedId && hasSize(map) && group.current?.hasLayer(sel.m)) {
      sel.m.setZIndexOffset(1000);
      group.current.zoomToShowLayer(sel.m, () => {
        // Le marqueur doit rester dans la partie de la carte que les panneaux ne masquent pas
        const ins = insetsRef.current;
        const size = map.getSize();
        const free = L.bounds([ins.left + 30, ins.top + 30], [size.x - (ins.right ?? 0) - 30, size.y - ins.bottom - 30]);
        const pt = map.latLngToContainerPoint(sel.m.getLatLng());
        if (!free.contains(pt)) map.panBy(pt.subtract(free.getCenter()), { animate: true, duration: 0.5 });
      });
    }
    if (prev && prev !== selectedId) markers.current.get(prev)?.m.setZIndexOffset(0);
  }, [selectedId, map, follow]);

  // Surbrillance au survol de la liste : on change seulement l'apparence du marqueur
  useEffect(() => {
    const prev = highlightRef.current;
    highlightRef.current = highlightId;
    for (const id of [prev, highlightId]) {
      const e = id ? markers.current.get(id) : null;
      if (e) e.m.setIcon(pillIcon(e.label, id === highlightId || id === selectedRef.current, e.g.isDemo));
      if (e) e.m.setZIndexOffset(id === highlightId ? 900 : id === selectedRef.current ? 1000 : 0);
    }
  }, [highlightId]);

  return null;
}

const userIcon = L.divIcon({ className: '', iconSize: [18, 18], iconAnchor: [9, 9], html: '<div class="user-dot"></div>' });

export function MapView({
  origin,
  golfs,
  radiusKm,
  selectedId,
  onSelect,
  unnamedLabel,
  labelFor,
  insets = { top: 0, bottom: 0, left: 0 },
  showRadius = true,
  focus = null,
  highlightId = null,
  hint = null,
}: {
  origin: Origin | null;
  golfs: GolfSummary[];
  radiusKm: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  unnamedLabel: string;
  labelFor: (g: GolfSummary) => string | null;
  /** Zones couvertes par l'interface (barre de recherche, tiroir, panneau) à éviter lors du cadrage */
  insets?: Insets;
  showRadius?: boolean;
  /** Golf sur lequel centrer la carte (écran 3) */
  focus?: GolfSummary | null;
  highlightId?: string | null;
  /** Centre de repli quand la position n'est pas connue */
  hint?: { lat: number; lon: number } | null;
}) {
  const { t } = useI18n();

  return (
    <section aria-label={t('map.label')} className="absolute inset-0">
      <MapContainer center={EUROPE} zoom={5} className="size-full" zoomControl={false} attributionControl={false}>
        <AttributionTop />
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={19}
          className="map-tiles"
        />
        <AutoResize />
        {!focus && <FitToRadius origin={origin} radiusKm={radiusKm} insets={insets} hint={hint} />}
        <FocusGolf golf={focus} insets={insets} />
        {origin && (
          <>
            {showRadius && <Circle
              center={[origin.lat, origin.lon]}
              radius={radiusKm * 1000}
              pathOptions={{ color: '#7fb6e6', weight: 1.5, dashArray: '4 8', fillColor: '#7fb6e6', fillOpacity: 0.06 }}
              interactive={false}
            />}
            <Marker position={[origin.lat, origin.lon]} icon={userIcon} title={t('map.you')} alt={t('map.you')} keyboard={false} zIndexOffset={-1000}>
              {/* Étiquette permanente quand la position vient de l'appareil */}
              {origin.source === 'gps' && (
                <Tooltip permanent direction="top" offset={[0, -12]} className="you-are-here">
                  {t('map.youAreHere')}
                </Tooltip>
              )}
            </Marker>
          </>
        )}
        <GolfMarkers golfs={golfs} selectedId={selectedId} highlightId={highlightId} onSelect={onSelect} labelFor={labelFor} unnamedLabel={unnamedLabel} insets={insets} follow={!focus} />
      </MapContainer>
    </section>
  );
}
