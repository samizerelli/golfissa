import L from '../lib/leafletGlobal';
import 'leaflet.markercluster';
import { useEffect, useRef, type MutableRefObject } from 'react';
import { Circle, MapContainer, Marker, TileLayer, Tooltip, useMap } from 'react-leaflet';
import type { GolfSummary, RadiusKm } from '../../shared/types';
import { useI18n } from '../i18n';
import { haversineKm } from '../lib/geo';
import type { MapViewport, Origin } from '../state/search';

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

/** Arrondit le rayon visible sur l'écran au palier serveur (10 / 25 / 50 / 100 km) qui le couvre. */
function snapRadiusKm(km: number): RadiusKm {
  if (km <= 12) return 10;
  if (km <= 30) return 25;
  if (km <= 60) return 50;
  return 100;
}

/** Cadrage exact sur le cercle du rayon de recherche (uniquement sur action de filtre, jamais pour contrer le zoom utilisateur). */
function FitToRadius({
  origin,
  radiusKm,
  fitTrigger,
  hasViewport,
  insets,
  hint,
  programmaticRef,
}: {
  origin: Origin | null;
  radiusKm: number;
  fitTrigger: number;
  hasViewport: boolean;
  insets: Insets;
  hint: { lat: number; lon: number } | null;
  programmaticRef: MutableRefObject<boolean>;
}) {
  const map = useMap();
  // On ne recadre que sur un changement d'origine, un clic dans le sélecteur de rayon (fitTrigger) ou un changement de panneau hors exploration manuelle
  const key = origin
    ? `${origin.lat},${origin.lon},${fitTrigger},${insets.left},${insets.right ?? 0},${insets.bottom}`
    : hint
      ? `hint:${hint.lat},${hint.lon}`
      : 'none';
  const last = useRef('');
  useEffect(() => {
    let fallback: ReturnType<typeof setTimeout> | null = null;
    let release: ReturnType<typeof setTimeout> | null = null;
    let startedAt = 0;
    let armed = false;
    const clear = () => {
      if (fallback) {
        clearTimeout(fallback);
        fallback = null;
      }
      map.off('moveend', onEnd);
      map.off('dragstart', clear);
      // Laisser passer le dernier « moveend » de l'animation avant de rendre la main au suivi manuel
      if (release) clearTimeout(release);
      release = setTimeout(() => {
        programmaticRef.current = false;
        armed = false;
        release = null;
      }, 350);
    };
    // Une animation interrompue (ex. nouvelle ville choisie pendant un déplacement) émet un « moveend » immédiat :
    // on attend la fin réelle du cadrage pour ne pas confondre la suite avec un zoom de l'utilisateur
    const onEnd = () => {
      if (Date.now() - startedAt < 800) return;
      clear();
    };
    const run = () => {
      if (hasViewport) {
        // L'utilisateur explore la carte manuellement : mémoriser la clé sans recadrer si seul le tiroir bouge
        last.current = key;
        return;
      }
      if (key === last.current || key === 'none' || !hasSize(map)) return;
      last.current = key;
      programmaticRef.current = true;
      if (release) {
        clearTimeout(release);
        release = null;
      }
      startedAt = Date.now();
      armed = true;
      map.on('moveend', onEnd);
      map.once('dragstart', clear);
      // Sécurité si flyToBounds est un no-op (carte déjà exactement cadrée)
      fallback = setTimeout(clear, 1500);
      if (!origin && hint) return void map.flyTo([hint.lat, hint.lon], 10, { duration: 0.9 });
      if (!origin) {
        clear();
        return;
      }
      // Boîte englobant le cercle : diamètre = 2 × rayon
      const bounds = L.latLng(origin.lat, origin.lon).toBounds(radiusKm * 2000);
      const pad = {
        paddingTopLeft: [insets.left + 16, insets.top + 16] as [number, number],
        paddingBottomRight: [(insets.right ?? 0) + 16, insets.bottom + 16] as [number, number],
      };
      // Saut lointain (> 500 km, ex. Europe → Bangkok / Maurice) : cadrage immédiat sans animation (évite les vols interrompus sur iOS)
      const farJump = map.getCenter().distanceTo(L.latLng(origin.lat, origin.lon)) > 500_000;
      if (farJump) {
        map.fitBounds(bounds, { ...pad, animate: false });
        clear();
        return;
      }
      map.flyToBounds(bounds, { ...pad, duration: 0.9 });
    };
    run();
    // Carte masquée au moment du changement : cadrage dès qu'elle retrouve une taille
    map.on('resize', run);
    // Sécurité (app iOS) : un vol interrompu (redimensionnement, geste, retour d'arrière-plan) peut laisser la carte
    // ailleurs, par exemple sur l'Europe après le choix de Bangkok. Si le lieu choisi n'est toujours pas visible et que
    // l'utilisateur n'explore pas la carte, on recadre.
    const verify = setTimeout(() => {
      if (!origin || hasViewport || !hasSize(map)) return;
      if (!map.getBounds().contains([origin.lat, origin.lon])) {
        last.current = '';
        run();
      }
    }, 2600);
    return () => {
      clearTimeout(verify);
      map.off('resize', run);
      if (fallback) clearTimeout(fallback);
      map.off('moveend', onEnd);
      map.off('dragstart', clear);
      if (release) clearTimeout(release);
      // Effet relancé en plein cadrage : ne jamais laisser la carte bloquée en mode « déplacement automatique »
      if (armed) programmaticRef.current = false;
    };
  }, [key, origin, radiusKm, hasViewport, map, insets, hint, programmaticRef]);
  return null;
}

/**
 * Suit le zoom et le déplacement manuels de la carte : calcule la zone réellement visible (hors panneaux/tiroir)
 * et met à jour en direct le périmètre et la liste des parcours.
 */
function ViewportTracker({
  enabled,
  insets,
  programmaticRef,
  onChange,
}: {
  enabled: boolean;
  insets: Insets;
  programmaticRef: MutableRefObject<boolean>;
  onChange?: (v: MapViewport) => void;
}) {
  const map = useMap();
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const insetsRef = useRef(insets);
  insetsRef.current = insets;

  useEffect(() => {
    if (!enabled || !onChangeRef.current) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onMoveEnd = () => {
      if (programmaticRef.current || !hasSize(map)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (programmaticRef.current || !hasSize(map)) return;
        const size = map.getSize();
        const ins = insetsRef.current;
        const left = ins.left;
        const right = size.x - (ins.right ?? 0);
        const top = ins.top;
        const bottom = size.y - ins.bottom;
        // Si la carte est presque entièrement masquée (tiroir plein écran), ne pas altérer la recherche
        if (right - left < 80 || bottom - top < 80) return;
        const nw = map.containerPointToLatLng([left, top]);
        const se = map.containerPointToLatLng([right, bottom]);
        const c = map.containerPointToLatLng([(left + right) / 2, (top + bottom) / 2]);
        const south = Math.min(nw.lat, se.lat);
        const north = Math.max(nw.lat, se.lat);
        const west = Math.min(nw.lng, se.lng);
        const east = Math.max(nw.lng, se.lng);
        const cornerKm = haversineKm(c.lat, c.lng, north, east);
        onChangeRef.current?.({
          bounds: { south, west, north, east },
          center: { lat: c.lat, lon: c.lng },
          radiusKm: snapRadiusKm(cornerKm),
        });
      }, 200);
    };
    map.on('moveend', onMoveEnd);
    return () => {
      if (timer) clearTimeout(timer);
      map.off('moveend', onMoveEnd);
    };
  }, [enabled, map, programmaticRef]);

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
  programmaticRef,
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
  programmaticRef: MutableRefObject<boolean>;
}) {
  const map = useMap();
  const { t } = useI18n();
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
        title: label
          ? `${name} · ${label}`
          : golf.access === 'members'
            ? name
            : `${name} · ${t('price.onSite')} (${t('price.notPublishedByClub')})`,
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
  }, [golfs, labelFor, unnamedLabel, map, t]);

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
        if (!free.contains(pt)) {
          programmaticRef.current = true;
          const clearPan = () => {
            programmaticRef.current = false;
          };
          map.once('moveend', clearPan);
          setTimeout(clearPan, 800);
          map.panBy(pt.subtract(free.getCenter()), { animate: true, duration: 0.5 });
        }
      });
    }
    if (prev && prev !== selectedId) markers.current.get(prev)?.m.setZIndexOffset(0);
  }, [selectedId, map, follow, programmaticRef]);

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
  fitTrigger = 0,
  hasViewport = false,
  selectedId,
  onSelect,
  onViewportChange,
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
  fitTrigger?: number;
  hasViewport?: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onViewportChange?: (v: MapViewport) => void;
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
  const programmaticRef = useRef(false);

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
        {!focus && (
          <FitToRadius
            origin={origin}
            radiusKm={radiusKm}
            fitTrigger={fitTrigger}
            hasViewport={hasViewport}
            insets={insets}
            hint={hint}
            programmaticRef={programmaticRef}
          />
        )}
        <ViewportTracker enabled={!focus && !!origin} insets={insets} programmaticRef={programmaticRef} onChange={onViewportChange} />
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
        <GolfMarkers golfs={golfs} selectedId={selectedId} highlightId={highlightId} onSelect={onSelect} labelFor={labelFor} unnamedLabel={unnamedLabel} insets={insets} follow={!focus} programmaticRef={programmaticRef} />
      </MapContainer>
    </section>
  );
}
