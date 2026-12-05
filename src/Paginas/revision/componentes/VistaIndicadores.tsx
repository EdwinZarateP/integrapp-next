'use client';
import React, { useEffect, useRef, useState } from "react";
import axios from "axios";
import Cookies from "js-cookie";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ResponsiveContainer, LabelList,
} from "recharts";
import {
  FaTruck, FaUserPlus, FaCheckCircle, FaUndo, FaExchangeAlt,
  FaTrash, FaExpand, FaCompress, FaSatelliteDish,
} from "react-icons/fa";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL;

/* ══════════════════════════════════════════════════════════════════════
   Tipos del canal en vivo (GET /vehiculos/en-vivo, SSE)
   ══════════════════════════════════════════════════════════════════════ */

interface EstadoVivo { estado: string; etiqueta: string; color: string }
interface KpisVivo {
  registradas_hoy: number; aprobadas_hoy: number; devueltas_hoy: number;
  en_revision: number; pendientes_conductor: number; en_actualizacion: number;
  flota_aprobada: number; total_flota: number;
}
/** Placa esperando en bandeja activa; `usuario` = quién la atendió (nombre). */
interface DemoradaVivo { placa: string; estado: string; fecha: string; usuario?: string | null }
interface EventoFeed {
  tipo: "nuevo_vehiculo" | "cambio_estado" | "nuevo_conductor" | "vehiculo_eliminado";
  placa?: string; estado?: string; antes?: string;
  usuario?: string | null; nombre?: string; regional?: string;
  fecha: string;
}
interface PanelVivo { kpis: KpisVivo; demoradas: DemoradaVivo[]; generado: string }

/* ══════════════════════════════════════════════════════════════════════
   Gráfica existente: tipos + helpers (sin cambios de comportamiento)
   ══════════════════════════════════════════════════════════════════════ */

interface EstadoRegistro { estado: string; etiqueta: string; color: string }
interface DiaRegistro { fecha: string; total: number; conteos: Record<string, number> }
interface RespuestaIndicadores {
  dias: number;
  desde: string;
  estados: EstadoRegistro[];
  series: DiaRegistro[];
}

/** "YYYY-MM-DD" → "dd/mm" (tick del eje X; sin new Date: la fecha del backend
 *  ya viene como día de Colombia, interpretarla como ISO la movería de día). */
const tickDia = (fecha: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(fecha);
  return m ? `${m[3]}/${m[2]}` : fecha;
};

/** "YYYY-MM-DD" → "dd/mm/aaaa" para el encabezado del tooltip. */
const fechaLarga = (fecha: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(fecha);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : fecha;
};

/** Tooltip del gráfico: fecha + una fila por estado (solo los > 0 de ese día)
 * con su color y el total — los valores viven aquí y en la tabla de totales
 * porque varios colores claros no superan 3:1 contra el fondo (relief). */
const TooltipRegistros = ({ active, payload, estados }: any) => {
  if (!active || !payload || !payload.length) return null;
  const dia = (payload[0]?.payload ?? {}) as Partial<DiaRegistro>;
  const conteos = dia.conteos || {};
  const conDatos = estados.filter((e: EstadoRegistro) => (conteos[e.estado] || 0) > 0);
  return (
    <div style={{
      background: '#fff', border: '1px solid #d6dee8', borderRadius: 10,
      padding: '10px 12px', boxShadow: '0 4px 14px rgba(20,40,60,.14)',
      fontSize: '0.8rem', minWidth: 190,
    }}>
      <strong style={{ display: 'block', marginBottom: 6 }}>{fechaLarga(dia.fecha || '')}</strong>
      {conDatos.map((e: EstadoRegistro) => (
        <div key={e.estado} style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '2px 0' }}>
          <span style={{ width: 9, height: 9, borderRadius: 2, background: e.color, flex: '0 0 auto' }} />
          <span style={{ color: '#3b4a5a' }}>{e.etiqueta}</span>
          <span style={{ marginLeft: 'auto', fontWeight: 700, color: '#22303e' }}>
            {conteos[e.estado]}
          </span>
        </div>
      ))}
      <div style={{ borderTop: '1px solid #e6ecf2', marginTop: 6, paddingTop: 5, display: 'flex' }}>
        <span style={{ color: '#22303e' }}>Total registradas</span>
        <span style={{ marginLeft: 'auto', fontWeight: 800 }}>{dia.total ?? 0}</span>
      </div>
    </div>
  );
};

/* ══════════════════════════════════════════════════════════════════════
   Helpers del panel en vivo
   ══════════════════════════════════════════════════════════════════════ */

const parseUTC = (iso: string): number => Date.parse(iso.endsWith("Z") ? iso : `${iso}Z`);

/** "hace 12s" / "hace 3m" / "hace 2h" — relativo al tick del reloj. */
const haceTexto = (iso: string, ahoraMs: number): string => {
  const seg = Math.max(0, Math.round((ahoraMs - parseUTC(iso)) / 1000));
  if (seg < 60) return `hace ${seg}s`;
  if (seg < 3600) return `hace ${Math.floor(seg / 60)}m`;
  if (seg < 86400) return `hace ${Math.floor(seg / 3600)}h`;
  return `hace ${Math.floor(seg / 86400)}d`;
};

/** Cronómetro de antigüedad: "12m" / "5h 03m" / "2d 14h". */
const edadTexto = (iso: string, ahoraMs: number): string => {
  const seg = Math.max(0, Math.round((ahoraMs - parseUTC(iso)) / 1000));
  const m = Math.floor(seg / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (d >= 1) return `${d}d ${h % 24}h`;
  if (h >= 1) return `${h}h ${String(m % 60).padStart(2, "0")}m`;
  return `${m}m`;
};

/** Semáforo de antigüedad: verde < 24h, ámbar < 72h, rojo ≥ 72h. */
const edadColor = (iso: string, ahoraMs: number): string => {
  const horas = (ahoraMs - parseUTC(iso)) / 3_600_000;
  if (horas >= 72) return "#dc2626";
  if (horas >= 24) return "#d97706";
  return "#16a34a";
};

/** Rangos de «Las más demoradas» (de peor a mejor). Cada grupo es un
 *  acordeón: el clic despliega las placas que hay adentro. */
const MS_DIA = 86_400_000;
const RANGOS_DEMORADAS = [
  { id: "m2", etiqueta: "Más de 2 meses", desdeMs: 60 * MS_DIA, hastaMs: Infinity, color: "#dc2626" },
  { id: "m1", etiqueta: "1 a 2 meses", desdeMs: 30 * MS_DIA, hastaMs: 60 * MS_DIA, color: "#ea580c" },
  { id: "s2m", etiqueta: "2 semanas a 1 mes", desdeMs: 14 * MS_DIA, hastaMs: 30 * MS_DIA, color: "#d97706" },
  { id: "s1", etiqueta: "1 a 2 semanas", desdeMs: 7 * MS_DIA, hastaMs: 14 * MS_DIA, color: "#ca8a04" },
];

const KPI_TARJETAS: Array<{ clave: keyof KpisVivo; etiqueta: string; icono: JSX.Element }> = [
  { clave: "registradas_hoy", etiqueta: "Registradas hoy", icono: <FaTruck /> },
  { clave: "aprobadas_hoy", etiqueta: "Aprobadas hoy", icono: <FaCheckCircle /> },
  { clave: "devueltas_hoy", etiqueta: "Devueltas hoy", icono: <FaUndo /> },
  { clave: "en_revision", etiqueta: "En revisión ahora", icono: <FaExchangeAlt /> },
  { clave: "pendientes_conductor", etiqueta: "Pendientes conductor", icono: <FaUserPlus /> },
  { clave: "flota_aprobada", etiqueta: "Flota aprobada", icono: <FaCheckCircle /> },
];

/**
 * Módulo «Indicadores» de /revision — versión Torre de Control EN VIVO
 * (2026-12-05): panel SSE (KPIs del día, tablero de actividad tipo
 * aeropuerto, placas más viejas con cronómetro) + la gráfica histórica
 * por día de siempre, que se refresca sola cuando llegan eventos.
 * El «Modo TV» (⛶) pide pantalla completa y oscurece el panel para
 * dejarse abierto en una pantalla de la oficina.
 */
const VistaIndicadores: React.FC<{ onVolver: () => void }> = ({ onVolver }) => {
  /* --- Gráfica histórica (estado preexistente) --- */
  const [dias, setDias] = useState<7 | 30 | 90>(30);
  const [estados, setEstados] = useState<EstadoRegistro[]>([]);
  const [series, setSeries] = useState<DiaRegistro[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Ventana consultada por el código async (una respuesta tardía tras cambiar
  // el chip no debe pisar la ventana nueva — patrón pestanaActivaRef).
  const diasEnVueloRef = useRef<7 | 30 | 90>(30);
  // Refresco de la gráfica disparado por eventos del canal en vivo
  // (debounce 6s: una tanda de aprobaciones = UNA re-consulta).
  const [refresco, setRefresco] = useState(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* --- Panel en vivo --- */
  const [kpis, setKpis] = useState<KpisVivo | null>(null);
  const [demoradas, setDemoradas] = useState<DemoradaVivo[]>([]);
  const [rangosAbiertos, setRangosAbiertos] = useState<Record<string, boolean>>({});
  const [estadosVivo, setEstadosVivo] = useState<EstadoVivo[]>([]);
  const [feed, setFeed] = useState<EventoFeed[]>([]);
  const [conectado, setConectado] = useState(false);
  const [tv, setTv] = useState(false);
  // Tick por segundo: mueve el reloj, los "hace Xs" y los cronómetros.
  const [ahoraMs, setAhoraMs] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setAhoraMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  /* Reloj de Colombia (el server y el navegador pueden estar en UTC). */
  const reloj = new Intl.DateTimeFormat("es-CO", {
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).format(new Date(ahoraMs));

  /* --- Canal SSE --- */
  useEffect(() => {
    if (!API_BASE || typeof window === "undefined" || !("EventSource" in window)) return;
    const fuente = new EventSource(`${API_BASE}/vehiculos/en-vivo`);

    fuente.onopen = () => setConectado(true);
    fuente.onerror = () => setConectado(false); // EventSource re-intenta solo

    fuente.addEventListener("hola", (e) => {
      setConectado(true);
      try {
        const datos = JSON.parse((e as MessageEvent).data);
        setEstadosVivo(datos.estados || []);
        setFeed(Array.isArray(datos.feed) ? datos.feed.slice(0, 30) : []);
      } catch { /* payload corrupto: se ignora */ }
    });

    fuente.addEventListener("panel", (e) => {
      try {
        const panel: PanelVivo = JSON.parse((e as MessageEvent).data);
        setKpis(panel.kpis);
        setDemoradas(panel.demoradas || []);
      } catch { /* noop */ }
    });

    const sumarAFila = (evento: EventoFeed) => {
      setFeed((prev) => [evento, ...prev].slice(0, 30));
      // La gráfica por día también cambió → refresco con debounce.
      if (evento.tipo === "nuevo_vehiculo" || evento.tipo === "cambio_estado") {
        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => setRefresco((n) => n + 1), 6000);
      }
    };
    const escuchar = (tipo: EventoFeed["tipo"]) => {
      fuente.addEventListener(tipo, (e) => {
        try { sumarAFila(JSON.parse((e as MessageEvent).data)); } catch { /* noop */ }
      });
    };
    (["nuevo_vehiculo", "cambio_estado", "nuevo_conductor", "vehiculo_eliminado"] as const)
      .forEach(escuchar);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      fuente.close();
    };
  }, []);

  /* --- Modo TV: pantalla completa sincronizada con el navegador (ESC) ---
     La clase en <body> oculta el shell de /revision (sidebar, topbar,
     encabezado) para que el panel ocupe TODA la pantalla sin scroll. */
  useEffect(() => {
    const alCambiar = () => setTv(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", alCambiar);
    return () => document.removeEventListener("fullscreenchange", alCambiar);
  }, []);
  useEffect(() => {
    document.body.classList.toggle("revx-tv-activo", tv);
    return () => document.body.classList.remove("revx-tv-activo");
  }, [tv]);
  const alternarTV = () => {
    try {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen();
    } catch { /* navegador que lo bloquea: queda el tema oscuro igual */ }
    setTv((v) => !v);
  };

  /* --- Carga de la gráfica (por ventana y por refresco en vivo) --- */
  useEffect(() => {
    const cargar = async () => {
      setCargando(true);
      setError(null);
      try {
        const res = await axios.get<RespuestaIndicadores>(
          `${API_BASE}/vehiculos/registros-por-dia`,
          { params: { dias, id_usuario: Cookies.get("seguridadId") } }
        );
        if (diasEnVueloRef.current !== dias) return; // llegó tarde
        setEstados(res.data.estados || []);
        setSeries(res.data.series || []);
      } catch (err: any) {
        if (diasEnVueloRef.current !== dias) return;
        setError(err?.response?.data?.detail || 'No se pudieron cargar los indicadores.');
      } finally {
        if (diasEnVueloRef.current === dias) setCargando(false);
      }
    };
    cargar();
  }, [dias, refresco]);

  // Cada día como objeto plano {fecha, total, [estado]: n} para el dataKey.
  // `conteos` se CONSERVA: el tooltip lo lee desde payload[0].payload para
  // pintar el desglose por estado del día.
  const datos = series.map(d => ({ fecha: d.fecha, total: d.total, conteos: d.conteos, ...d.conteos }));

  // Totales de la ventana por estado (chips-resumen: además son el «relief»
  // legible de los colores claros que no superan 3:1 contra el fondo).
  const totalVentana = series.reduce((s, d) => s + d.total, 0);
  const totalesPorEstado = estados.map(e => ({
    ...e,
    n: series.reduce((s, d) => s + (d.conteos[e.estado] || 0), 0),
  })).filter(e => e.n > 0);

  const etiquetaEstado = (estado?: string): string =>
    estadosVivo.find(e => e.estado === estado)?.etiqueta || estado || "—";
  const colorEstado = (estado?: string): string =>
    estadosVivo.find(e => e.estado === estado)?.color || "#94a3b8";

  /* Icono del tablero según el tipo de evento. */
  const iconoFila = (ev: EventoFeed) => {
    if (ev.tipo === "nuevo_vehiculo") return <FaTruck />;
    if (ev.tipo === "nuevo_conductor") return <FaUserPlus />;
    if (ev.tipo === "vehiculo_eliminado") return <FaTrash />;
    if (ev.estado === "aprobado") return <FaCheckCircle />;
    if (ev.estado === "devuelto") return <FaUndo />;
    return <FaExchangeAlt />;
  };

  /* Descripción legible de la fila. */
  const textoFila = (ev: EventoFeed) => {
    if (ev.tipo === "nuevo_vehiculo")
      return <>Placa registrada · <span style={{ color: colorEstado(ev.estado) }}>{etiquetaEstado(ev.estado)}</span></>;
    if (ev.tipo === "nuevo_conductor")
      return <>Conductor creado{ev.regional ? ` · ${ev.regional}` : ""}</>;
    if (ev.tipo === "vehiculo_eliminado") return <>Ficha eliminada</>;
    return (
      <>
        {ev.antes ? <span style={{ color: colorEstado(ev.antes) }}>{etiquetaEstado(ev.antes)}</span> : null}
        {ev.antes ? " → " : ""}
        <span style={{ color: colorEstado(ev.estado), fontWeight: 700 }}>{etiquetaEstado(ev.estado)}</span>
        {ev.usuario ? <span style={{ color: "inherit", opacity: 0.75 }}> · por {ev.usuario}</span> : null}
      </>
    );
  };

  return (
    <>
      {/* ═══════════ PANEL EN VIVO (Torre de Control) ═══════════ */}
      <section className={`revx-vivo${tv ? " revx-vivo--tv" : ""}`}>

        <div className="revx-vivo-barra">
          <span className={`revx-vivo-faro${conectado ? "" : " revx-vivo-faro--apagado"}`}>
            <FaSatelliteDish />
          </span>
          <strong className="revx-vivo-titulo">Torre de Control</strong>
          <span className={`revx-vivo-estado${conectado ? "" : " revx-vivo-estado--caido"}`}>
            <span className="revx-vivo-punto" /> {conectado ? "EN VIVO" : "RECONECTANDO…"}
          </span>
          <span className="revx-vivo-reloj">{reloj}</span>
          <button className="revx-vivo-btn-tv" onClick={alternarTV}
            title={tv ? "Salir del modo TV (ESC)" : "Modo TV: pantalla completa"}>
            {tv ? <FaCompress /> : <FaExpand />}
            <span>{tv ? "Salir de TV" : "Modo TV"}</span>
          </button>
        </div>

        {/* KPIs del día — el número «salta» (animación) cuando cambia. */}
        <div className="revx-vivo-kpis">
          {KPI_TARJETAS.map(k => (
            <div key={k.clave} className="revx-vivo-kpi">
              <span className="revx-vivo-kpi-icono">{k.icono}</span>
              <span className="revx-vivo-kpi-valor">
                {kpis ? <span key={kpis[k.clave]} className="revx-vivo-salto">{kpis[k.clave]}</span> : "—"}
              </span>
              <span className="revx-vivo-kpi-etiqueta">{k.etiqueta}</span>
            </div>
          ))}
        </div>

        <div className="revx-vivo-columnas">
          {/* Tablero de actividad (filas que entran solas). */}
          <div className="revx-vivo-caja revx-vivo-feed">
            <h3 className="revx-vivo-caja-titulo">Actividad</h3>
            {feed.length === 0 && (
              <p className="revx-vivo-vacio">
                Sin movimientos todavía — en cuanto alguien registre una placa,
                apruebe o cree un conductor, aparece aquí al instante.
              </p>
            )}
            <ul>
              {feed.map((ev, i) => (
                <li key={`${ev.fecha}-${ev.placa || ev.nombre}-${i}`}
                  className={`revx-vivo-fila${i === 0 ? " revx-vivo-fila--nueva" : ""}`}>
                  <span className="revx-vivo-fila-icono" style={{ color: colorEstado(ev.estado) }}>
                    {iconoFila(ev)}
                  </span>
                  <span className="revx-vivo-fila-placa">{ev.placa || ev.nombre}</span>
                  <span className="revx-vivo-fila-texto">{textoFila(ev)}</span>
                  <span className="revx-vivo-fila-hace">{haceTexto(ev.fecha, ahoraMs)}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Placas demoradas por rango de antigüedad (acordeones). */}
          <div className="revx-vivo-caja revx-vivo-viejos">
            <h3 className="revx-vivo-caja-titulo">Las más demoradas</h3>
            {demoradas.length === 0 && (
              <p className="revx-vivo-vacio">Nada estancado: no hay placas esperando.</p>
            )}
            {RANGOS_DEMORADAS.map(rango => {
              const items = demoradas.filter(v => {
                const ms = ahoraMs - parseUTC(v.fecha);
                return ms >= rango.desdeMs && ms < rango.hastaMs;
              });
              if (items.length === 0) return null;
              const abierto = Boolean(rangosAbiertos[rango.id]);
              return (
                <div key={rango.id} className="revx-vivo-rango">
                  <button
                    className="revx-vivo-rango-cab"
                    onClick={() => setRangosAbiertos(p => ({ ...p, [rango.id]: !p[rango.id] }))}
                    aria-expanded={abierto}
                  >
                    <span className="revx-vivo-rango-etiqueta">{rango.etiqueta}</span>
                    <span className="revx-vivo-rango-conteo" style={{ background: rango.color }}>
                      {items.length}
                    </span>
                    <span className="revx-vivo-rango-chevron">{abierto ? "▾" : "▸"}</span>
                  </button>
                  {abierto && (
                    <ul>
                      {items.map(v => (
                        <li key={v.placa} className="revx-vivo-vieja">
                          <span className="revx-vivo-vieja-placa">{v.placa}</span>
                          <span className="revx-vivo-vieja-estado">
                            <span className="revx-vivo-vieja-punto"
                              style={{ background: colorEstado(v.estado) }} />
                            {etiquetaEstado(v.estado)}
                          </span>
                          <span className="revx-vivo-vieja-edad"
                            style={{ color: edadColor(v.fecha, ahoraMs) }}>
                            ⏱ {edadTexto(v.fecha, ahoraMs)}
                          </span>
                          {v.usuario && (
                            <span className="revx-vivo-vieja-usuario">👤 {v.usuario}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
            {demoradas.length > 0 && RANGOS_DEMORADAS.every(r => !demoradas.some(v => {
              const ms = ahoraMs - parseUTC(v.fecha);
              return ms >= r.desdeMs && ms < r.hastaMs;
            })) && (
              <p className="revx-vivo-vacio">Nada con más de una semana esperando 👌</p>
            )}
          </div>
        </div>
      </section>

      {/* ═══════════ GRÁFICA HISTÓRICA (se oculta en modo TV) ═══════════ */}
      {!tv && (
        <section className="revx-tarjeta">
          <div className="rev-toolbar" style={{ flexWrap: 'wrap', gap: 10 }}>
            {[7, 30, 90].map(d => (
              <button
                key={d}
                className="rev-est-btn-fuentes"
                onClick={() => { diasEnVueloRef.current = d as 7 | 30 | 90; setDias(d as 7 | 30 | 90); }}
                style={{
                  fontWeight: dias === d ? 800 : 600,
                  background: dias === d ? '#e8f1fb' : undefined,
                  borderColor: dias === d ? '#2e6da4' : undefined,
                }}
              >
                Últimos {d} días
              </button>
            ))}
            <button
              className="rev-est-btn-fuentes"
              onClick={() => { diasEnVueloRef.current = dias; setDias(dias); }}
              title="Volver a consultar el backend"
            >
              ↻ Actualizar
            </button>
            <button
              className="rev-est-btn-fuentes"
              onClick={onVolver}
              title="Volver a las bandejas de revisión"
            >
              ← Volver
            </button>
          </div>

          <p style={{ color: '#5a6472', fontSize: '0.85rem', margin: '8px 0 4px' }}>
            Placas <strong>registradas por día</strong> y el estado en que están hoy. Cada barra
            apila los estados del día — el número encima es el total de placas registradas ese día.
          </p>

          {/* Chips de totales por estado en la ventana (leyenda numérica). */}
          {!cargando && !error && totalesPorEstado.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '6px 0 14px' }}>
              <strong style={{ fontSize: '0.85rem', color: '#22303e', alignSelf: 'center' }}>
                {totalVentana} registradas en {dias} días:
              </strong>
              {totalesPorEstado.map(e => (
                <span key={e.estado} style={{
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                  border: '1px solid #d6dee8', borderRadius: 999,
                  padding: '3px 10px', fontSize: '0.78rem', background: '#fff',
                  color: '#3b4a5a',
                }}>
                  <span style={{ width: 9, height: 9, borderRadius: 2, background: e.color }} />
                  {e.etiqueta} · <strong style={{ color: '#22303e' }}>{e.n}</strong>
                </span>
              ))}
            </div>
          )}

          {cargando && <p style={{ color: '#7f8c8d' }}>Cargando indicadores…</p>}
          {error && <p style={{ color: '#c0392b' }}>{error}</p>}

          {!cargando && !error && (
            <div style={{ width: '100%', height: 420 }}>
              {series.length === 0 || totalVentana === 0 ? (
                <p style={{ color: '#7f8c8d', padding: '40px 0', textAlign: 'center' }}>
                  No hay placas registradas en los últimos {dias} días.
                </p>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={datos} margin={{ top: 24, right: 16, left: 0, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="fecha"
                      tickFormatter={tickDia}
                      tick={{ fontSize: 11, fill: '#5a6472' }}
                      interval="preserveStartEnd"
                      minTickGap={18}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: '#5a6472' }}
                      label={{ value: 'Placas', angle: -90, position: 'insideLeft', fontSize: 11, fill: '#5a6472' }}
                    />
                    <Tooltip content={<TooltipRegistros estados={estados} />} cursor={{ fill: 'rgba(46,109,164,.06)' }} />
                    <Legend wrapperStyle={{ fontSize: '0.78rem', paddingTop: 8 }} />
                    {estados.map((e, i) => (
                      <Bar
                        key={e.estado}
                        dataKey={e.estado}
                        name={e.etiqueta}
                        stackId="registros"
                        fill={e.color}
                        // Separación de 2px del color del fondo entre segmentos de
                        // la pila (marcas: hueco de superficie entre rellenos).
                        stroke="#ffffff"
                        strokeWidth={1}
                        isAnimationActive={false}
                      >
                        {/* Total del día sobre la barra (solo el último segmento);
                            los días SIN registros no pintan el 0 (ruido visual). */}
                        {i === estados.length - 1 && (
                          <LabelList dataKey="total" position="top"
                            formatter={(v: number) => (v ? v : '')}
                            style={{ fontSize: 10.5, fill: '#22303e', fontWeight: 700 }} />
                        )}
                      </Bar>
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          )}
        </section>
      )}
    </>
  );
};

export default VistaIndicadores;
