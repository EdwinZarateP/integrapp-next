'use client';
import { useEffect, useState, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Cell, LabelList,
} from 'recharts';
import {
  FaUserEdit, FaClipboardCheck, FaExchangeAlt, FaMoneyBillWave, FaFilter,
  FaUndo, FaExclamationTriangle, FaHourglassHalf, FaInbox, FaCoins,
  FaStopwatch, FaExternalLinkAlt, FaCheckCircle,
} from 'react-icons/fa';
import HeaderModulo from '@/Componentes/HeaderModulo';
import { hogarPorPerfil } from '@/Funciones/hogarPorPerfil';
import {
  obtenerIndicadoresOtrosCostos, getClientes,
  type IndicadoresOtrosCostos, type ResumenArea,
} from '@/Funciones/ApiPedidos/otrosCostos';
// Hoja propia IOC-*: el tablero no hereda estilos de otros módulos (rediseño
// 2026-12-16) — la identidad corporativa la pone HeaderModulo.
import './estilos.css';

const PERFILES_PERMITIDOS = ['ADMIN', 'OPERATIVO', 'DESPACHADOR', 'COORDINADOR', 'CONTROL', 'FINANCIERO', 'ANALISTA'];

// Paleta validada CVD — un color estable por área en tarjetas, gráficos y tabs.
const AREAS = [
  { clave: 'operativo' as const, etiqueta: 'Operativo', color: '#2a78d6', icono: FaUserEdit },
  { clave: 'aprobacion' as const, etiqueta: 'Aprobación', color: '#eb6834', icono: FaClipboardCheck },
  { clave: 'tramite' as const, etiqueta: 'Trámite Vulcano', color: '#1baf7a', icono: FaExchangeAlt },
  { clave: 'pago' as const, etiqueta: 'Pago', color: '#c98a00', icono: FaMoneyBillWave },
];
type Area = (typeof AREAS)[number];

// Texto oscuro sobre el chip sólido del área (amarillo #eda100 no da
// contraste con blanco; su variante oscurecida sí).
const textoChip = (a: Area) => (a.clave === 'pago' ? '#1f2937' : '#ffffff');

const ESTADOS = [
  { clave: 'borrador', etiqueta: 'Borrador' },
  { clave: 'pendiente_aprobacion', etiqueta: 'Pendiente' },
  { clave: 'devuelto', etiqueta: 'Devuelto' },
  { clave: 'rechazado', etiqueta: 'Rechazado' },
  { clave: 'aprobado', etiqueta: 'Aprobado' },
];

const hoyCol = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const fechaCol = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

const inicioMesCol = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
};

const formatMoney = (v: any) => `$${Number(v || 0).toLocaleString('es-CO')}`;

const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const fechaEtiqueta = (iso: string) => {
  const [a, m, d] = (iso || '').split('-');
  return d ? `${Number(d)} ${MESES_CORTOS[Number(m) - 1] ?? m}` : iso;
};
const periodoEtiqueta = (periodo: string) => {
  const [a, m] = periodo.split('-');
  return `${MESES_CORTOS[Number(m) - 1] ?? m} ${a?.slice(2)}`;
};

const mensajeError = (e: any): string => {
  const d = e?.response?.data;
  if (typeof d === 'string' && d) return d;
  if (d?.detail) return String(d.detail);
  return 'No se pudieron cargar los indicadores.';
};

// Tooltip compartido: título + filas con valores formateados y sufijo.
const TooltipSimple = ({ active, payload, label, sufijo = '' }: any) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="IOC-tooltip">
      <div className="IOC-tooltipTitulo">{label}</div>
      {payload.map((p: any) => (
        <div key={p.dataKey} className="IOC-tooltipFila">
          <span style={{ color: p.color || p.payload?.fill }}>●</span>{' '}
          {p.name}:{' '}
          <b>{typeof p.value === 'number' ? p.value.toLocaleString('es-CO') : p.value}{sufijo}</b>
        </div>
      ))}
    </div>
  );
};

// Atajos de rango (reutilizan el mismo filtro fecha_inicio/fecha_fin).
const atajosPara = (hoy: string) => [
  { id: '30', etiqueta: '30 días', ini: fechaCol(new Date(Date.now() - 29 * 86400000)), fin: hoy },
  { id: '90', etiqueta: '90 días', ini: fechaCol(new Date(Date.now() - 89 * 86400000)), fin: hoy },
  { id: 'mes', etiqueta: 'Mes actual', ini: inicioMesCol(), fin: hoy },
];

// ── Skeleton del tablero completo (shimmer CSS, sin librerías) ────────────────
const Skeleton = ({ className = '' }: { className?: string }) => (
  <div className={`IOC-skel ${className}`} />
);

const SkeletonTablero = () => (
  <main className="IOC-main">
    <Skeleton className="IOC-skelSeccion" />
    <div className="IOC-resumen">
      {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="IOC-skelTile" />)}
    </div>
    <div className="IOC-areas">
      {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="IOC-skelCard" />)}
    </div>
    <div className="IOC-grid2">
      <Skeleton className="IOC-skelChart" />
      <Skeleton className="IOC-skelChart" />
    </div>
    <div className="IOC-grid2">
      <Skeleton className="IOC-skelChart" />
      <Skeleton className="IOC-skelChart" />
    </div>
    <Skeleton className="IOC-skelTabla" />
  </main>
);

type OrdenCampo = 'dias' | 'habiles' | 'valor';

const IndicadoresOtrosCostosP: React.FC = () => {
  const router = useRouter();
  const [usuario, setUsuario] = useState('');
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [datos, setDatos] = useState<IndicadoresOtrosCostos | null>(null);
  const [clientes, setClientes] = useState<string[]>([]);

  const [fFechaIni, setFFechaIni] = useState(fechaCol(new Date(Date.now() - 89 * 86400000)));
  const [fFechaFin, setFFechaFin] = useState(hoyCol());
  const [fCliente, setFCliente] = useState('');
  const [areaActiva, setAreaActiva] = useState<Area['clave']>('operativo');
  const [orden, setOrden] = useState<{ campo: OrdenCampo; desc: boolean }>({ campo: 'dias', desc: true });

  useEffect(() => {
    const u = document.cookie.match(/(^| )usuarioPedidosCookie=([^;]+)/)?.[2] || '';
    const p = document.cookie.match(/(^| )perfilPedidosCookie=([^;]+)/)?.[2] || '';
    if (!u) { router.replace('/LoginUsuario'); return; }
    if (!PERFILES_PERMITIDOS.includes(p)) { router.replace(hogarPorPerfil()); return; }
    setUsuario(u);
    getClientes().then(setClientes).catch(() => {});
    cargar(u);
  }, [router]);

  const cargar = useCallback(async (u?: string, rango?: { fecha_inicio?: string; fecha_fin?: string }) => {
    const usr = u ?? usuario;
    if (!usr) return;
    setCargando(true);
    setError('');
    try {
      const data = await obtenerIndicadoresOtrosCostos({
        usuario: usr,
        fecha_inicio: rango?.fecha_inicio ?? (fFechaIni || undefined),
        fecha_fin: rango?.fecha_fin ?? (fFechaFin || undefined),
        cliente: fCliente || undefined,
      });
      setDatos(data);
    } catch (e: any) {
      setError(mensajeError(e));
    } finally {
      setCargando(false);
    }
  }, [usuario, fFechaIni, fFechaFin, fCliente]);

  // Atajo de rango: fija inputs Y recarga (la consulta usa el rango explícito).
  const aplicarAtajo = (ini: string, fin: string) => {
    setFFechaIni(ini);
    setFFechaFin(fin);
    cargar(usuario, { fecha_inicio: ini, fecha_fin: fin });
  };

  // ── Derivados (solo presentación; ninguna fórmula de negocio cambia) ──────
  const pendientes = datos?.pendientes;
  const atajos = atajosPara(hoyCol());
  const atajoActivo = atajos.find((a) => a.ini === fFechaIni && a.fin === fFechaFin)?.id;

  const totalPendientes = pendientes
    ? AREAS.reduce((s, a) => s + (pendientes[a.clave]?.total ?? 0), 0)
    : 0;
  const valorPendiente = pendientes
    ? AREAS.reduce((s, a) => s + (pendientes[a.clave]?.valor_pendiente ?? 0), 0)
    : 0;

  const etapas = datos?.tiempos.etapas ?? [];
  const etapaTotal = etapas.find((e) => e.clave === 'total');
  const tramos = etapas.filter((e) => e.clave !== 'total' && e.prom_dias !== null);
  const tramoMax = tramos.length
    ? tramos.reduce((a, b) => ((b.prom_dias ?? 0) > (a.prom_dias ?? 0) ? b : a))
    : null;

  // Área con mayor espera promedio (solo áreas con cola).
  const areaMasLenta = pendientes
    ? AREAS.filter((a) => (pendientes[a.clave]?.total ?? 0) > 0)
      .reduce<Area | null>((a, b) => (
        a === null || (pendientes![b.clave].prom_dias > pendientes![a.clave].prom_dias) ? b : a
      ), null)
    : null;

  const dataTiempos = tramos.map((e) => ({
    etiqueta: e.etiqueta,
    detalle: e.detalle,
    dias: e.prom_dias,
    n: e.n,
    mediana: e.mediana_dias,
    fill: tramoMax && e.clave === tramoMax.clave ? '#dc2626' : '#94a3b8',
  }));
  const dataSerie = (datos?.tiempos.serie_mensual ?? []).map((s) => ({
    periodo: periodoEtiqueta(s.periodo),
    dias: s.prom_dias_total,
    n: s.n,
  }));
  const dev = datos?.devoluciones;
  const dataRework = [
    { tipo: 'Con devolución', dias: dev?.prom_dias_total_con_devolucion ?? 0, fill: '#dc2626' },
    { tipo: 'Sin devolución', dias: dev?.prom_dias_total_sin_devolucion ?? 0, fill: '#16a34a' },
  ];

  const areaObj = AREAS.find((a) => a.clave === areaActiva)!;
  const areaDatos: ResumenArea | undefined = pendientes?.[areaActiva];

  // Orden de la tabla (dentro de las más antiguas del área).
  const filas = useMemo(() => {
    const base = areaDatos?.mas_antiguas ?? [];
    const campo = orden.campo === 'dias' ? 'dias' : orden.campo === 'habiles' ? 'dias_habiles' : 'valor_total';
    return [...base].sort((x, y) => (orden.desc ? y[campo] - x[campo] : x[campo] - y[campo]));
  }, [areaDatos, orden]);
  const maxDias = Math.max(1, ...filas.map((f) => f.dias));

  const thOrden = (campo: OrdenCampo, etiqueta: string) => (
    <th aria-sort={orden.campo === campo ? (orden.desc ? 'descending' : 'ascending') : 'none'}>
      <button
        type="button"
        className={`IOC-thOrden ${orden.campo === campo ? 'IOC-thOrdenActivo' : ''}`}
        onClick={() => setOrden((o) => ({ campo, desc: o.campo === campo ? !o.desc : true }))}
      >
        {etiqueta}
        <span className="IOC-thFlecha">{orden.campo === campo ? (orden.desc ? '▼' : '▲') : '↕'}</span>
      </button>
    </th>
  );

  return (
    <div className="IOC-page">
      {/* Sin enlaces de navegación: para moverse entre módulos está el menú
          lateral del hub (decisión del usuario 2026-12-16). */}
      <HeaderModulo
        titulo="Indicadores Otros Costos"
        subtitulo="Gestión del flujo por área"
      />

      {/* ── Barra de filtros compacta ───────────────────────────────────────
          El rango SOLO alimenta tiempos/devoluciones; los pendientes son la
          foto de hoy (todos los clientes) — se comunica con badges, no con
          letra pequeña. */}
      <div className="IOC-toolbar">
        <span className="IOC-toolbarLabel">Pagadas</span>
        <input
          type="date"
          className="IOC-input"
          aria-label="Fecha inicial"
          value={fFechaIni}
          max={fFechaFin}
          onChange={(e) => setFFechaIni(e.target.value)}
        />
        <span className="IOC-toolbarSep">→</span>
        <input
          type="date"
          className="IOC-input"
          aria-label="Fecha final"
          value={fFechaFin}
          min={fFechaIni}
          max={hoyCol()}
          onChange={(e) => setFFechaFin(e.target.value)}
        />
        <div className="IOC-atajos" role="group" aria-label="Atajos de rango">
          {atajos.map((a) => (
            <button
              key={a.id}
              type="button"
              className={`IOC-atajo ${atajoActivo === a.id ? 'IOC-atajoActivo' : ''}`}
              onClick={() => aplicarAtajo(a.ini, a.fin)}
            >
              {a.etiqueta}
            </button>
          ))}
        </div>
        <select
          className="IOC-select"
          aria-label="Cliente"
          value={fCliente}
          onChange={(e) => setFCliente(e.target.value)}
        >
          <option value="">Todos los clientes</option>
          {clientes.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <button type="button" className="IOC-btnPrimario" onClick={() => cargar()}>
          <FaFilter /> Aplicar
        </button>
      </div>

      {cargando && !datos ? (
        <SkeletonTablero />
      ) : error ? (
        <main className="IOC-main">
          <div className="IOC-error" role="alert">
            <p><FaExclamationTriangle /> {error}</p>
            <button type="button" className="IOC-btnPrimario" onClick={() => cargar()}>
              <FaUndo /> Reintentar
            </button>
          </div>
        </main>
      ) : !datos ? null : (
        <main className={`IOC-main ${cargando ? 'IOC-refrescando' : ''}`}>

          {/* ── Resumen ejecutivo ───────────────────────────────────────────
              Volumen (azul pizarra) y tiempo (ámbar) con acentos distintos:
              son problemas distintos. */}
          <div className="IOC-resumen">
            <div className="IOC-tile IOC-tileVolumen">
              <div className="IOC-tileIcono"><FaInbox /></div>
              <div className="IOC-tileCuerpo">
                <span className="IOC-tileLabel">Solicitudes pendientes <em>hoy</em></span>
                <span className="IOC-tileValor">{totalPendientes.toLocaleString('es-CO')}</span>
                <span className="IOC-tileSub">volumen en las 4 áreas</span>
              </div>
            </div>
            <div className="IOC-tile IOC-tileVolumen">
              <div className="IOC-tileIcono"><FaCoins /></div>
              <div className="IOC-tileCuerpo">
                <span className="IOC-tileLabel">Valor pendiente <em>hoy</em></span>
                <span className="IOC-tileValor">{formatMoney(valorPendiente)}</span>
                <span className="IOC-tileSub">suma de las 4 áreas</span>
              </div>
            </div>
            <div className="IOC-tile IOC-tileTiempo">
              <div className="IOC-tileIcono"><FaHourglassHalf /></div>
              <div className="IOC-tileCuerpo">
                <span className="IOC-tileLabel">Ciclo completo <em>rango</em></span>
                <span className="IOC-tileValor">
                  {etapaTotal?.prom_dias !== null && etapaTotal?.prom_dias !== undefined
                    ? `${etapaTotal.prom_dias} días`
                    : 's/d'}
                </span>
                <span className="IOC-tileSub">
                  {etapaTotal?.n
                    ? `mediana ${etapaTotal.mediana_dias} d · ${datos.tiempos.n_pagadas} pagadas`
                    : 'sin pagadas en el rango'}
                </span>
              </div>
            </div>
            <div className="IOC-tile IOC-tileTiempo">
              <div className="IOC-tileIcono"><FaStopwatch /></div>
              <div className="IOC-tileCuerpo">
                <span className="IOC-tileLabel">Mayor espera promedio <em>hoy</em></span>
                <span className="IOC-tileValor IOC-tileValorTexto">
                  {areaMasLenta
                    ? `${areaMasLenta.etiqueta} · ${pendientes![areaMasLenta.clave].prom_dias} d`
                    : 'sin cola'}
                </span>
                <span className="IOC-tileSub">
                  {tramoMax ? `área más lenta del ciclo: ${tramoMax.etiqueta}` : '—'}
                </span>
              </div>
            </div>
          </div>

          {/* ── Tarjetas por área (seleccionables → filtran la tabla) ──────── */}
          <section className="IOC-seccion">
            <header className="IOC-seccionHeader">
              <h2>Pendientes por área</h2>
              <span className="IOC-badgeHoy"><FaCheckCircle /> Foto de hoy · todos los clientes</span>
            </header>
            <div className="IOC-areas">
              {AREAS.map((a) => {
                const d = pendientes?.[a.clave];
                const Icono = a.icono;
                const activa = areaActiva === a.clave;
                return (
                  <button
                    key={a.clave}
                    type="button"
                    className={`IOC-areaCard ${activa ? 'IOC-areaCardActiva' : ''}`}
                    style={{ '--area': a.color } as React.CSSProperties}
                    aria-pressed={activa}
                    onClick={() => setAreaActiva(a.clave)}
                  >
                    <span className="IOC-areaCabecera">
                      <span className="IOC-areaIcono"><Icono /></span>
                      <span className="IOC-areaNombre">{a.etiqueta}</span>
                      {activa && <span className="IOC-areaSel">filtrando tabla</span>}
                    </span>
                    <span className="IOC-areaCifra">
                      {d?.total ?? 0}
                      <em>solicitudes</em>
                    </span>
                    <span className="IOC-areaStats">
                      <span className="IOC-areaStat">
                        <span className="IOC-areaStatLabel">Espera promedio</span>
                        <span className="IOC-areaStatValor">
                          {(d?.total ?? 0) > 0 ? `${d!.prom_dias} días (${d!.prom_dias_habiles} háb.)` : 'al día'}
                        </span>
                      </span>
                      <span className="IOC-areaStat">
                        <span className="IOC-areaStatLabel">Valor pendiente</span>
                        <span className="IOC-areaStatValor">{formatMoney(d?.valor_pendiente ?? 0)}</span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* ── Tiempos por área (depende del rango) ───────────────────────── */}
          <section className="IOC-seccion">
            <header className="IOC-seccionHeader">
              <h2>Tiempos por área</h2>
              <span className="IOC-badgeRango">
                {datos.tiempos.n_pagadas.toLocaleString('es-CO')} pagadas · {fechaEtiqueta(datos.filtro.fecha_inicio)} → {fechaEtiqueta(datos.filtro.fecha_fin)}
              </span>
            </header>
            {datos.tiempos.n_pagadas === 0 ? (
              <div className="IOC-card"><div className="IOC-vacio">
                No hay solicitudes pagadas en el rango seleccionado
              </div></div>
            ) : (
              <div className="IOC-grid2">
                {/* Barras horizontales: cada tramo lleva el NOMBRE DEL ÁREA
                    (Operativo / Aprobación / Trámite Vulcano / Pago — los mismos
                    de las tarjetas y tabs; no el tramo técnico). El tooltip aclara
                    qué tramo mide y quién lo ejecuta. La más lenta en rojo. */}
                <div className="IOC-card">
                  <h3 className="IOC-cardTitulo">Duración promedio por área</h3>
                  <div className="IOC-chart">
                    <ResponsiveContainer width="100%" height={300}>
                      <BarChart data={dataTiempos} layout="vertical" margin={{ top: 8, right: 56, left: 8, bottom: 8 }}>
                        <CartesianGrid horizontal={false} stroke="#e8edf3" strokeDasharray="4 4" />
                        <XAxis type="number" unit=" d" tick={{ fontSize: 12, fill: '#475569' }} axisLine={{ stroke: '#cbd5e1' }} tickLine={false} />
                        <YAxis type="category" dataKey="etiqueta" width={150} tick={{ fontSize: 12, fill: '#334155' }} axisLine={false} tickLine={false} />
                        <Tooltip
                          content={({ active, payload }: any) => {
                            if (!active || !payload?.length) return null;
                            const p = payload[0].payload;
                            return (
                              <div className="IOC-tooltip">
                                <div className="IOC-tooltipTitulo">{p.etiqueta}</div>
                                <div className="IOC-tooltipFila" style={{ color: '#64748b' }}>{p.detalle}</div>
                                <div className="IOC-tooltipFila">
                                  <span style={{ color: p.fill }}>●</span> Días promedio: <b>{p.dias}</b>
                                </div>
                                <div className="IOC-tooltipFila">
                                  Mediana: <b>{p.mediana} d</b> · n: <b>{p.n}</b>
                                </div>
                              </div>
                            );
                          }}
                          cursor={{ fill: 'rgba(15,25,40,0.04)' }}
                        />
                        <Bar dataKey="dias" name="Días promedio" radius={[0, 4, 4, 0]} animationDuration={700}>
                          {dataTiempos.map((d, i) => <Cell key={i} fill={d.fill} />)}
                          <LabelList
                            dataKey="dias"
                            position="right"
                            offset={8}
                            formatter={(v: number) => (v !== null && v !== undefined ? `${v.toLocaleString('es-CO')} d` : '')}
                            style={{ fill: '#0f172a', fontWeight: 700, fontSize: 12 }}
                          />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  {tramoMax && (
                    <p className="IOC-cardNota">
                      <span className="IOC-notaDestacada">▲ {tramoMax.etiqueta}</span> concentra la mayor
                      duración promedio ({tramoMax.prom_dias} d · mediana {tramoMax.mediana_dias} · n {tramoMax.n}).
                      <span className="IOC-cardNotaGris"> Tramo: {tramoMax.detalle}.</span>
                    </p>
                  )}
                  <p className="IOC-cardNota IOC-cardNotaGris">
                    n por área: {tramos.map((e) => `${e.etiqueta}: ${e.n}`).join(' · ')}
                  </p>
                </div>

                {/* Evolución mensual del ciclo completo. */}
                <div className="IOC-card">
                  <h3 className="IOC-cardTitulo">Evolución del ciclo completo</h3>
                  {dataSerie.length === 0 ? (
                    <div className="IOC-vacio">Sin pagadas con ciclo completo en el rango</div>
                  ) : (
                    <>
                      <div className="IOC-chart">
                        <ResponsiveContainer width="100%" height={300}>
                          <LineChart data={dataSerie} margin={{ top: 20, right: 24, left: 8, bottom: 8 }}>
                            <CartesianGrid stroke="#e8edf3" strokeDasharray="4 4" vertical={false} />
                            <XAxis dataKey="periodo" tick={{ fontSize: 12, fill: '#475569' }} axisLine={{ stroke: '#cbd5e1' }} tickLine={false} />
                            <YAxis unit=" d" tick={{ fontSize: 12, fill: '#475569' }} width={48} axisLine={false} tickLine={false} />
                            <Tooltip
                              content={({ active, payload }: any) => {
                                if (!active || !payload?.length) return null;
                                const p = payload[0].payload;
                                return (
                                  <div className="IOC-tooltip">
                                    <div className="IOC-tooltipTitulo">{p.periodo}</div>
                                    <div className="IOC-tooltipFila">
                                      <span style={{ color: '#2a78d6' }}>●</span> Ciclo promedio: <b>{p.dias.toLocaleString('es-CO')} días</b>
                                    </div>
                                    <div className="IOC-tooltipFila">
                                      <span style={{ color: '#64748b' }}>●</span> Pagadas: <b>{p.n.toLocaleString('es-CO')}</b>
                                    </div>
                                  </div>
                                );
                              }}
                            />
                            <Line
                              type="monotone"
                              dataKey="dias"
                              name="Días"
                              stroke="#2a78d6"
                              strokeWidth={2.5}
                              dot={{ r: 5, fill: '#2a78d6', strokeWidth: 2, stroke: '#ffffff' }}
                              activeDot={{ r: 7 }}
                              animationDuration={700}
                            >
                              {dataSerie.length <= 12 && (
                                <LabelList
                                  dataKey="dias"
                                  position="top"
                                  offset={12}
                                  formatter={(v: number) => `${v} d`}
                                  style={{ fill: '#334155', fontWeight: 600, fontSize: 11 }}
                                />
                              )}
                            </Line>
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                      <p className="IOC-cardNota IOC-cardNotaGris">
                        Promedio de días entre creación y pago, por mes en que se pagó.
                      </p>
                    </>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* ── Cuellos de botella ─────────────────────────────────────────── */}
          <section className="IOC-seccion">
            <header className="IOC-seccionHeader">
              <h2>Cuellos de botella</h2>
              <span className="IOC-badgeRango">
                rework del rango · {fechaEtiqueta(datos.filtro.fecha_inicio)} → {fechaEtiqueta(datos.filtro.fecha_fin)}
              </span>
            </header>
            <div className="IOC-grid2">
              <div className="IOC-card">
                {tramoMax && (
                  <p className="IOC-cuelloFrase">
                    <span className="IOC-notaDestacada">▲ Área más lenta del ciclo:</span> {tramoMax.etiqueta}
                    {' '}— {tramoMax.prom_dias} días promedio en su tramo ({tramoMax.detalle}).
                  </p>
                )}
                {areaMasLenta && (
                  <p className="IOC-cuelloFrase">
                    <span className="IOC-notaDestacada">▲ Área con más espera:</span> {areaMasLenta.etiqueta}
                    {' '}— {pendientes![areaMasLenta.clave].prom_dias} días promedio,
                    {' '}{pendientes![areaMasLenta.clave].total} solicitudes.
                  </p>
                )}
                {dev && (dev.con_devolucion > 0 || dev.rechazadas > 0) ? (
                  <>
                    <div className="IOC-reworkKpis">
                      <div className="IOC-reworkKpi">
                        <span className="IOC-reworkValor">{dev.con_devolucion.toLocaleString('es-CO')}</span>
                        <span className="IOC-reworkLabel">pagadas con devolución</span>
                      </div>
                      <div className="IOC-reworkKpi">
                        <span className="IOC-reworkValor">{dev.eventos_devolucion.toLocaleString('es-CO')}</span>
                        <span className="IOC-reworkLabel">eventos de devolución</span>
                      </div>
                      <div className="IOC-reworkKpi">
                        <span className="IOC-reworkValor">{dev.rechazadas.toLocaleString('es-CO')}</span>
                        <span className="IOC-reworkLabel">rechazadas sin resolver</span>
                      </div>
                    </div>
                    {dev.por_rol.length > 0 && (
                      <p className="IOC-cardNota">
                        Quién devuelve:{' '}
                        {dev.por_rol.map((r) => (
                          <span key={r.rol} className="IOC-chipRol">{r.rol}: {r.eventos}</span>
                        ))}
                      </p>
                    )}
                  </>
                ) : (
                  <div className="IOC-vacio">Sin rework en el rango seleccionado</div>
                )}
              </div>

              {/* Rework: el costo en días de una devolución (comparativa de
                  poblaciones separadas — sin mezclar métricas). */}
              <div className="IOC-card">
                <h3 className="IOC-cardTitulo">Costo de la devolución</h3>
                {dev && (dev.prom_dias_total_con_devolucion !== null || dev.prom_dias_total_sin_devolucion !== null) ? (
                  <>
                    <div className="IOC-chart">
                      <ResponsiveContainer width="100%" height={220}>
                        <BarChart data={dataRework} margin={{ top: 24, right: 16, left: 8, bottom: 8 }}>
                          <CartesianGrid vertical={false} stroke="#e8edf3" strokeDasharray="4 4" />
                          <XAxis dataKey="tipo" tick={{ fontSize: 12, fill: '#475569' }} axisLine={{ stroke: '#cbd5e1' }} tickLine={false} />
                          <YAxis unit=" d" tick={{ fontSize: 12, fill: '#475569' }} width={44} axisLine={false} tickLine={false} />
                          <Tooltip content={<TooltipSimple sufijo=" días" />} cursor={{ fill: 'rgba(15,25,40,0.04)' }} />
                          <Bar dataKey="dias" name="Ciclo promedio" radius={[4, 4, 0, 0]} animationDuration={700}>
                            {dataRework.map((d, i) => <Cell key={i} fill={d.fill} />)}
                            <LabelList
                              dataKey="dias"
                              position="top"
                              formatter={(v: number) => `${v} d`}
                              style={{ fill: '#0f172a', fontWeight: 700, fontSize: 12 }}
                            />
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <p className="IOC-cardNota IOC-cardNotaGris">
                      Ciclo total promedio de las pagadas del rango, según pasaron o no por devolución.
                    </p>
                  </>
                ) : (
                  <div className="IOC-vacio">Sin pagadas con ciclo completo en el rango</div>
                )}
              </div>
            </div>
          </section>

          {/* ── Tabla de gestión: más antiguas por área ─────────────────────── */}
          <section className="IOC-seccion">
            <header className="IOC-seccionHeader">
              <h2>Solicitudes más antiguas</h2>
              <span className="IOC-badgeHoy"><FaCheckCircle /> Foto de hoy</span>
            </header>
            <div className="IOC-card IOC-tablaCard">
              <div className="IOC-tabs" role="tablist" aria-label="Área del listado">
                {AREAS.map((a) => {
                  const activa = areaActiva === a.clave;
                  return (
                    <button
                      key={a.clave}
                      type="button"
                      role="tab"
                      aria-selected={activa}
                      className={`IOC-tab ${activa ? 'IOC-tabActivo' : ''}`}
                      style={activa ? { background: a.color, borderColor: a.color, color: textoChip(a) } : {}}
                      onClick={() => setAreaActiva(a.clave)}
                    >
                      {a.etiqueta} · {pendientes?.[a.clave]?.total ?? 0}
                    </button>
                  );
                })}
              </div>

              {filas.length === 0 ? (
                <div className="IOC-vacio">
                  {areaObj.etiqueta} está al día — no hay solicitudes esperando acción
                </div>
              ) : (
                <div className="IOC-tablaWrap">
                  <table className="IOC-tabla">
                    <thead>
                      <tr>
                        <th>Consecutivo</th>
                        <th>Cliente</th>
                        <th>Estado</th>
                        {thOrden('dias', 'Antigüedad')}
                        {thOrden('habiles', 'Días hábiles')}
                        {thOrden('valor', 'Valor')}
                      </tr>
                    </thead>
                    <tbody>
                      {filas.map((m) => (
                        <tr key={m.consecutivo}>
                          <td>
                            <button
                              type="button"
                              className="IOC-link"
                              onClick={() => router.push('/OtrosCostos')}
                              title="Abrir módulo de solicitudes"
                            >
                              {m.consecutivo}
                              <FaExternalLinkAlt className="IOC-linkIcono" />
                            </button>
                          </td>
                          <td className="IOC-celdaCliente">{m.cliente || '—'}</td>
                          <td>
                            <span className={`IOC-badge IOC-badge-${m.estado}`}>
                              {ESTADOS.find((e) => e.clave === m.estado)?.etiqueta ?? m.estado}
                            </span>
                          </td>
                          <td>
                            <span className="IOC-diasCelda">
                              <span className="IOC-diasNum">{m.dias.toLocaleString('es-CO')} d</span>
                              {/* Antigüedad RELATIVA dentro del listado (sin
                                  umbrales arbitrarios): la barra crece con la
                                  espera propia de la tabla. */}
                              <span
                                className="IOC-diasBarra"
                                style={{ width: `${Math.round((m.dias / maxDias) * 100)}%`, background: areaObj.color }}
                              />
                            </span>
                          </td>
                          <td className="IOC-num">{m.dias_habiles.toLocaleString('es-CO')}</td>
                          <td className="IOC-num">{formatMoney(m.valor_total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          <p className="IOC-footer">
            Generado {datos.generado_en} (UTC) · tiempos calculados sobre la trazabilidad de cada solicitud.
          </p>
        </main>
      )}
    </div>
  );
};

export default IndicadoresOtrosCostosP;
