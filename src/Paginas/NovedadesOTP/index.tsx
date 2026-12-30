/**
 * Novedades Justificadas OT — gestión (2026-10-29).
 *
 * Sube un Excel (GUIA / CAUSAL / JUSTIFICACION — plantilla descargable) cuyas
 * guías justificadas pasan al segmento «Justificadas» del gráfico On Time del
 * dashboard de clientes y quedan excluidas del % OT (fue excusada). Causales
 * SOLO del catálogo `causales_ot` (reagenda cita, siniestro, derrumbe...).
 *
 * Todo queda con trazabilidad: quién registró/actualizó cada justificación y
 * bitácora de auditoría (carga/actualización/borrado) en el backend.
 *
 * Perfiles: ADMIN, ANALISTA, COORDINADOR, CONTROL, OPERATIVO (el backend
 * también lo exige; aquí solo se oculta la UI).
 */
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import HeaderModulo from '@/Componentes/HeaderModulo';
import { trackAccion } from '@/Funciones/telemetriaApp';
import './estilos.css';

const API = process.env.NEXT_PUBLIC_API_BASE_URL || '';
const PERFILES_AUTORIZADOS = ['ADMIN', 'ANALISTA', 'COORDINADOR', 'CONTROL', 'OPERATIVO'];

type Novedad = {
  id: string;
  guia: string;
  causal: string;
  justificacion: string;
  creado_por?: { usuario?: string; nombre?: string; fecha?: string };
  actualizado_por?: { usuario?: string; nombre?: string; fecha?: string };
  updated_at?: string;
};

type ResultadoCarga = {
  mensaje: string;
  procesadas: { fila: number; guia: string; accion: string }[];
  errores: { fila: number; guia: string; detalle: string }[];
};

// (2026-12-30) Guías eliminadas del informe TMS (movidas al espejo PG
// informe_guias_tms_eliminadas para conservar trazabilidad).
type GuiaEliminada = {
  guia: string;
  nombre_cliente?: string | null;
  destinatario?: string | null;
  ciudad_destino?: string | null;
  fecha_emision?: string | null;
  estado?: string | null;
  eliminada_por?: string | null;
  nombre_eliminador?: string | null;
  motivo_eliminacion?: string | null;
  fecha_eliminacion?: string | null;
};

type ResultadoEliminacion = {
  mensaje: string;
  eliminadas: string[];
  no_encontradas: string[];
};

const fmtFecha = (iso?: string) => {
  if (!iso) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const d = new Date(`${iso.slice(0, 23)}Z`);
  if (isNaN(d.getTime())) return `${m[3]}-${m[2]}-${m[1]}`;
  return d.toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' });
};

export default function NovedadesOTP() {
  const router = useRouter();
  const [perfil, setPerfil] = useState('');
  const [usuario, setUsuario] = useState('');
  const [autorizado, setAutorizado] = useState<boolean | null>(null);

  const [causales, setCausales] = useState<string[]>([]);
  const [novedades, setNovedades] = useState<Novedad[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState('');
  const [pagina, setPagina] = useState(1);
  const [cargando, setCargando] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const [resultado, setResultado] = useState<ResultadoCarga | null>(null);
  const [error, setError] = useState('');
  const inputArchivo = useRef<HTMLInputElement>(null);
  const LIMITE = 50;

  // Modal de registro manual / edición (2026-10-30): null = cerrado.
  const [modal, setModal] = useState<{ novedad: Novedad | null } | null>(null);
  const [mGuia, setMGuia] = useState('');
  const [mCausal, setMCausal] = useState('');
  const [mJust, setMJust] = useState('');
  const [mError, setMError] = useState('');
  const [guardando, setGuardando] = useState(false);

  // (2026-12-30) Modal de eliminación de guías del informe TMS: null = cerrado;
  // dos pestañas — «eliminar» (la gestión) y «historial» (trazabilidad de lo
  // eliminado, tabla espejo PG).
  const [modalElim, setModalElim] = useState<'eliminar' | 'historial' | null>(null);
  const [eGuias, setEGuias] = useState('');
  const [eMotivo, setEMotivo] = useState('');
  const [eError, setEError] = useState('');
  const [eResultado, setEResultado] = useState<ResultadoEliminacion | null>(null);
  const [eliminando, setEliminando] = useState(false);
  const [historialElim, setHistorialElim] = useState<GuiaEliminada[]>([]);
  const [cargandoHistorial, setCargandoHistorial] = useState(false);

  const abrirModalElim = (pestana: 'eliminar' | 'historial') => {
    setModalElim(pestana);
    setEGuias('');
    setEMotivo('');
    setEError('');
    setEResultado(null);
    if (pestana === 'historial') consultarEliminadas();
  };

  const cerrarModalElim = () => setModalElim(null);

  // Escape también cierra el modal de eliminación.
  useEffect(() => {
    if (!modalElim) return;
    const alTeclear = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrarModalElim(); };
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [modalElim]);

  const consultarEliminadas = async () => {
    setCargandoHistorial(true);
    try {
      const r = await fetch(`${API}/novedades-ot/guias-eliminadas?usuario=${encodeURIComponent(usuario)}&limite=200`);
      const data = await r.json();
      if (!r.ok) throw new Error(data.detail || 'Error al consultar las eliminadas');
      setHistorialElim(data.eliminadas || []);
    } catch (e) {
      setEError(e instanceof Error ? e.message : 'Error al consultar');
    } finally {
      setCargandoHistorial(false);
    }
  };

  // Una o varias guías: separadas por salto de línea, coma, punto y coma o espacio.
  const parsearGuias = (texto: string) =>
    Array.from(new Set(
      texto.split(/[\s,;]+/).map(g => g.trim().toUpperCase()).filter(Boolean)
    ));

  const eliminarGuiasTms = async () => {
    if (eliminando) return;
    const guias = parsearGuias(eGuias);
    if (!guias.length || !eMotivo.trim()) return;
    if (!confirm(
      `Se van a ELIMINAR ${guias.length} guía(s) del informe TMS (dejan de contar en el indicador OT).\n` +
      'La fila completa queda guardada en la tabla de eliminados, con usted y el motivo como trazabilidad.\n\n¿Continuar?'
    )) return;
    setEliminando(true);
    setEError('');
    setEResultado(null);
    trackAccion('eliminar_guias_tms');
    try {
      const r = await fetch(`${API}/novedades-ot/eliminar-guias-tms?usuario=${encodeURIComponent(usuario)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guias, motivo: eMotivo.trim() }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.detail || 'Error al eliminar las guías');
      setEResultado(data);
    } catch (err) {
      setEError(err instanceof Error ? err.message : 'Error al eliminar');
    } finally {
      setEliminando(false);
    }
  };

  useEffect(() => {
    const u = document.cookie.match(/(^| )usuarioPedidosCookie=([^;]+)/)?.[2] || '';
    const p = (document.cookie.match(/(^| )perfilPedidosCookie=([^;]+)/)?.[2] || '').toUpperCase();
    setUsuario(u);
    setPerfil(p);
    setAutorizado(PERFILES_AUTORIZADOS.includes(p));
  }, []);

  const consultar = useCallback(async (pag = 1, busq = '') => {
    setCargando(true);
    setError('');
    try {
      const params = new URLSearchParams({ usuario, pagina: String(pag), limite: String(LIMITE) });
      if (busq.trim()) params.set('q', busq.trim());
      const r = await fetch(`${API}/novedades-ot/?${params.toString()}`);
      const data = await r.json();
      if (!r.ok) throw new Error(data.detail || 'Error al consultar las novedades');
      setNovedades(data.novedades || []);
      setTotal(data.total || 0);
      setPagina(pag);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al consultar');
    } finally {
      setCargando(false);
    }
  }, [usuario]);

  useEffect(() => {
    if (autorizado && usuario) {
      fetch(`${API}/novedades-ot/causales?usuario=${encodeURIComponent(usuario)}`)
        .then(r => r.json())
        .then(d => setCausales(d.causales || []))
        .catch(() => setCausales([]));
      consultar(1);
    }
  }, [autorizado, usuario, consultar]);

  const subirExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const archivo = e.target.files?.[0];
    if (!archivo) return;
    trackAccion('cargar_excel_novedades');
    setSubiendo(true);
    setError('');
    setResultado(null);
    try {
      const fd = new FormData();
      fd.append('archivo', archivo);
      const r = await fetch(`${API}/novedades-ot/importar-excel?usuario=${encodeURIComponent(usuario)}`, {
        method: 'POST',
        body: fd,
      });
      const data = await r.json();
      if (!r.ok) {
        // 422 todo-o-nada: detail = {mensaje, errores[]} (rechazo completo).
        if (data.detail && typeof data.detail === 'object') {
          setResultado({ mensaje: data.detail.mensaje, procesadas: [], errores: data.detail.errores || [] });
        } else {
          throw new Error(data.detail || 'Error al cargar el Excel');
        }
      } else {
        setResultado(data);
        consultar(1, q);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al cargar el Excel');
    } finally {
      setSubiendo(false);
      if (inputArchivo.current) inputArchivo.current.value = '';
    }
  };

  const borrar = async (nov: Novedad) => {
    if (!confirm(`¿Eliminar la justificación de la guía ${nov.guia}?\n(Queda registrada en auditoría quién la borró.)`)) return;
    try {
      const r = await fetch(
        `${API}/novedades-ot/eliminar?usuario=${encodeURIComponent(usuario)}&id=${encodeURIComponent(nov.id)}`,
        { method: 'DELETE' }
      );
      const data = await r.json();
      if (!r.ok) throw new Error(data.detail || 'Error al eliminar');
      consultar(pagina, q);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al eliminar');
    }
  };

  const abrirModal = (nov: Novedad | null) => {
    setModal({ novedad: nov });
    setMGuia(nov?.guia || '');
    setMCausal(nov?.causal || '');
    setMJust(nov?.justificacion || '');
    setMError('');
  };

  const cerrarModal = () => setModal(null);

  // Escape cierra el modal (mismo patrón del detalle de día del dashboard).
  useEffect(() => {
    if (!modal) return;
    const alTeclear = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrarModal(); };
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [modal]);

  const guardarManual = async () => {
    if (guardando) return;
    setGuardando(true);
    setMError('');
    try {
      const r = await fetch(`${API}/novedades-ot/guardar?usuario=${encodeURIComponent(usuario)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guia: mGuia, causal: mCausal, justificacion: mJust }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.detail || 'Error al guardar');
      cerrarModal();
      // La lista ordena por updated_at desc → la guía queda de primeras.
      consultar(1, q);
    } catch (err) {
      setMError(err instanceof Error ? err.message : 'Error al guardar');
    } finally {
      setGuardando(false);
    }
  };

  if (autorizado === null) return <div className="NV-pagina"><p className="NV-cargando">Cargando…</p></div>;

  if (!autorizado) {
    return (
      <div className="NV-pagina">
        <HeaderModulo titulo="Novedades OT Justificadas" />
        <div className="NV-container">
          <div className="NV-sinAcceso">
            <h1>Novedades Justificadas OT</h1>
            <p>Tu perfil <b>{perfil || '—'}</b> no tiene acceso a este módulo.</p>
            <p className="NV-hint">Perfiles autorizados: {PERFILES_AUTORIZADOS.join(', ')}.</p>
          </div>
        </div>
      </div>
    );
  }

  const hayMas = pagina * LIMITE < total;

  return (
    <div className="NV-pagina">
      <HeaderModulo titulo="Novedades OT Justificadas" />
      <div className="NV-container">
      <header className="NV-header">
        <div>
          <h1>🧾 Novedades Justificadas OT</h1>
          <p className="NV-sub">
            Las guías justificadas pasan al segmento «Justificadas» del gráfico On Time
            del dashboard de clientes (excluidas del % OT). Todo queda con trazabilidad
            de quién lo registró.
          </p>
        </div>
      </header>

      <section className="NV-card">
        <h2 className="NV-cardTitulo">Cargar Excel</h2>
        <p className="NV-cardSub">
          Columnas: <b>GUIA · CAUSAL · JUSTIFICACION</b> — el causal debe ser uno del
          catálogo: {causales.length ? causales.map(c => <span key={c} className="NV-chip">{c}</span>) : 'cargando…'}
        </p>
        <div className="NV-acciones">
          <label className={`NV-boton NV-botonPrimario ${subiendo ? 'NV-deshabilitado' : ''}`}>
            {subiendo ? 'Subiendo…' : '⬆ Subir Excel'}
            <input ref={inputArchivo} type="file" accept=".xlsx" onChange={subirExcel} disabled={subiendo} hidden />
          </label>
          <button className="NV-boton" onClick={() => abrirModal(null)} disabled={subiendo}>
            ＋ Nueva justificación
          </button>
          <a
            className="NV-boton"
            href={`${API}/novedades-ot/plantilla`}
            title="Excel de ejemplo con las columnas esperadas"
          >
            ⬇ Plantilla
          </a>
          {/* Export de TODA la base (genera el backend con openpyxl): guía,
              causal, justificación + quién registró/actualizó y cuándo. */}
          <a
            className="NV-boton"
            href={`${API}/novedades-ot/exportar?usuario=${encodeURIComponent(usuario)}`}
            title="Descarga TODAS las justificaciones activas en Excel"
          >
            ⬇ Excel
          </a>
          {/* (2026-12-30) Guías que Siscore eliminó pero siguen vivas en el
              informe TMS contando en el OT: retiro manual CON trazabilidad
              (la fila se mueve a informe_guias_tms_eliminadas, no se pierde). */}
          <button
            className="NV-boton NV-botonEliminar"
            onClick={() => abrirModalElim('eliminar')}
            disabled={subiendo}
            title="Retirar guías del informe TMS moviéndolas a la tabla de eliminados (con trazabilidad)"
          >
            🗑 Eliminar guías del TMS
          </button>
        </div>

        {resultado && (() => {
          const rechazada = resultado.procesadas.length === 0 && resultado.errores.length > 0;
          return (
            <div className="NV-resultado">
              <p className={rechazada ? 'NV-resultadoError' : 'NV-resultadoOk'}>
                {rechazada ? '⛔' : '✅'} {resultado.mensaje}
              </p>
              {resultado.errores.length > 0 && (
                <details className="NV-errores" open={rechazada}>
                  <summary>⚠ {resultado.errores.length} fila(s) con error (ver detalle)</summary>
                  <ul>
                    {resultado.errores.slice(0, 50).map((e, i) => (
                      <li key={i}>Fila {e.fila} · guía <b>{e.guia || '—'}</b>: {e.detalle}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          );
        })()}
        {error && <p className="NV-error">❌ {error}</p>}
      </section>

      <section className="NV-card">
        <div className="NV-listaHeader">
          <h2 className="NV-cardTitulo">Justificaciones activas <span className="NV-badge">{total}</span></h2>
          <div className="NV-buscador">
            <input
              type="search"
              placeholder="Buscar guía, causal o justificación…"
              value={q}
              onChange={e => setQ(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') consultar(1, q); }}
            />
            <button className="NV-boton" onClick={() => consultar(1, q)}>Buscar</button>
          </div>
        </div>

        {cargando ? (
          <p className="NV-cargando">Consultando…</p>
        ) : novedades.length === 0 ? (
          <p className="NV-vacio">Sin justificaciones registradas{q ? ' para esa búsqueda' : ''}.</p>
        ) : (
          <>
            <div className="NV-tablaWrap">
              <table className="NV-tabla">
                <thead>
                  <tr>
                    <th>Guía</th>
                    <th>Causal</th>
                    <th>Justificación</th>
                    <th>Registrada por</th>
                    <th>Actualizada</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {novedades.map(n => {
                    const reg = n.creado_por || {};
                    const act = n.actualizado_por || {};
                    return (
                      <tr key={n.id}>
                        <td className="NV-guia">{n.guia}</td>
                        <td><span className="NV-chip">{n.causal}</span></td>
                        <td className="NV-just">{n.justificacion}</td>
                        <td>
                          <span className="NV-quien">{reg.nombre || reg.usuario || '—'}</span>
                          {act.usuario && reg.usuario !== act.usuario && (
                            <span className="NV-quienSub"> · últ. {act.nombre || act.usuario}</span>
                          )}
                        </td>
                        <td className="NV-fecha">{fmtFecha(n.updated_at)}</td>
                        <td className="NV-accionesFila">
                          <button className="NV-editar" onClick={() => abrirModal(n)} title="Editar justificación">✏️</button>
                          <button className="NV-borrar" onClick={() => borrar(n)} title="Eliminar (queda en auditoría)">🗑</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="NV-paginacion">
              <span>Mostrando {novedades.length} de {total}</span>
              <div>
                <button className="NV-boton" disabled={pagina <= 1 || cargando} onClick={() => consultar(pagina - 1, q)}>← Anterior</button>{' '}
                <button className="NV-boton" disabled={!hayMas || cargando} onClick={() => consultar(pagina + 1, q)}>Siguiente →</button>
              </div>
            </div>
          </>
        )}
      </section>

      {modalElim && (
        <div className="NV-modalFondo" onClick={e => { if (e.target === e.currentTarget) cerrarModalElim(); }}>
          <div className="NV-modalCard NV-modalElim">
            <div className="NV-modalTitulo">
              <h3>🗑 Eliminar guías del informe TMS</h3>
              <button className="NV-modalCerrar" onClick={cerrarModalElim} title="Cerrar (Escape)">✕</button>
            </div>
            <div className="NV-elimTabs" role="tablist">
              <button
                role="tab" aria-selected={modalElim === 'eliminar'}
                className={`NV-elimTab ${modalElim === 'eliminar' ? 'NV-elimTabActivo' : ''}`}
                onClick={() => { setModalElim('eliminar'); setEError(''); }}
              >
                Eliminar
              </button>
              <button
                role="tab" aria-selected={modalElim === 'historial'}
                className={`NV-elimTab ${modalElim === 'historial' ? 'NV-elimTabActivo' : ''}`}
                onClick={() => { setModalElim('historial'); setEError(''); consultarEliminadas(); }}
              >
                Eliminadas ({historialElim.length || '…'})
              </button>
            </div>

            {modalElim === 'eliminar' ? (
              <>
                <p className="NV-elimAviso">
                  Para guías que <b>Siscore eliminó</b> pero siguen apareciendo en el informe TMS
                  (cuentan en el indicador OT). La fila NO se pierde: se mueve a la tabla
                  <b> informe_guias_tms_eliminadas</b> con usted, la fecha y el motivo.
                </p>
                <label className="NV-campo">
                  Guías (una o varias — separadas por salto de línea, coma o espacio)
                  <textarea
                    value={eGuias}
                    onChange={e => setEGuias(e.target.value)}
                    placeholder={'801235940\n801236001, 801236014'}
                    rows={4}
                    autoFocus
                  />
                  <span className="NV-campoHint">
                    {parsearGuias(eGuias).length > 0 && `${parsearGuias(eGuias).length} guía(s) detectada(s).`}
                  </span>
                </label>
                <label className="NV-campo">
                  Motivo (obligatorio — queda en la trazabilidad)
                  <textarea
                    value={eMotivo}
                    onChange={e => setEMotivo(e.target.value)}
                    placeholder="P. ej. guía eliminada en Siscore (anulación de reparto), seguía contando en el OT"
                    rows={2}
                  />
                </label>
                {eResultado && (
                  <div className="NV-resultado">
                    <p className={eResultado.eliminadas.length ? 'NV-resultadoOk' : 'NV-resultadoError'}>
                      {eResultado.eliminadas.length ? '✅' : '⛔'} {eResultado.mensaje}
                    </p>
                    {eResultado.eliminadas.length > 0 && (
                      <p className="NV-elimLista">Eliminadas: <b>{eResultado.eliminadas.join(', ')}</b></p>
                    )}
                    {eResultado.no_encontradas.length > 0 && (
                      <p className="NV-elimLista NV-elimNoEncontradas">
                        No estaban en el informe: <b>{eResultado.no_encontradas.join(', ')}</b>
                      </p>
                    )}
                  </div>
                )}
                {eError && <p className="NV-error">❌ {eError}</p>}
                <div className="NV-modalAcciones">
                  <button className="NV-boton" onClick={cerrarModalElim} disabled={eliminando}>Cerrar</button>
                  <button
                    className="NV-boton NV-botonEliminar"
                    onClick={eliminarGuiasTms}
                    disabled={eliminando || parsearGuias(eGuias).length === 0 || !eMotivo.trim()}
                  >
                    {eliminando ? 'Eliminando…' : `🗑 Eliminar ${parsearGuias(eGuias).length || ''} guía(s)`}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="NV-elimAviso">
                  Trazabilidad de las guías retiradas del informe TMS: la fila completa vive en
                  <b> informe_guias_tms_eliminadas</b> (quién, cuándo y por qué).
                </p>
                {cargandoHistorial ? (
                  <p className="NV-cargando">Consultando…</p>
                ) : historialElim.length === 0 ? (
                  <p className="NV-vacio">Sin guías eliminadas todavía.</p>
                ) : (
                  <div className="NV-tablaWrap NV-elimTablaWrap">
                    <table className="NV-tabla">
                      <thead>
                        <tr>
                          <th>Guía</th>
                          <th>Cliente</th>
                          <th>Destinatario</th>
                          <th>F. Emisión</th>
                          <th>Motivo</th>
                          <th>Eliminada por</th>
                          <th>Fecha</th>
                        </tr>
                      </thead>
                      <tbody>
                        {historialElim.map(h => (
                          <tr key={`${h.guia}-${h.fecha_eliminacion}`}>
                            <td className="NV-guia">{h.guia}</td>
                            <td>{h.nombre_cliente || '—'}</td>
                            <td>{h.destinatario || '—'}</td>
                            <td className="NV-fecha">{h.fecha_emision?.slice(0, 10) || '—'}</td>
                            <td className="NV-just">{h.motivo_eliminacion || '—'}</td>
                            <td>
                              <span className="NV-quien">{h.nombre_eliminador || h.eliminada_por || '—'}</span>
                            </td>
                            <td className="NV-fecha">{fmtFecha(h.fecha_eliminacion ?? undefined)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {eError && <p className="NV-error">❌ {eError}</p>}
                <div className="NV-modalAcciones">
                  <button className="NV-boton" onClick={() => consultarEliminadas()} disabled={cargandoHistorial}>
                    ↻ Refrescar
                  </button>
                  <button className="NV-boton" onClick={cerrarModalElim}>Cerrar</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {modal && (
        <div className="NV-modalFondo" onClick={e => { if (e.target === e.currentTarget) cerrarModal(); }}>
          <div className="NV-modalCard">
            <div className="NV-modalTitulo">
              <h3>{modal.novedad ? `Editar justificación · ${modal.novedad.guia}` : 'Nueva justificación'}</h3>
              <button className="NV-modalCerrar" onClick={cerrarModal} title="Cerrar (Escape)">✕</button>
            </div>
            <label className="NV-campo">
              Guía
              <input
                value={mGuia}
                onChange={e => setMGuia(e.target.value)}
                placeholder="Número de guía del TMS"
                disabled={!!modal.novedad}
                autoFocus={!modal.novedad}
              />
              {modal.novedad && (
                <span className="NV-campoHint">La guía identifica la justificación (upsert) — para cambiarla, elimina y crea una nueva.</span>
              )}
            </label>
            <label className="NV-campo">
              Causal
              <select value={mCausal} onChange={e => setMCausal(e.target.value)}>
                <option value="">Seleccione un causal…</option>
                {causales.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="NV-campo">
              Justificación
              <textarea
                value={mJust}
                onChange={e => setMJust(e.target.value)}
                placeholder="Motivo por el que la guía queda justificada (p. ej. reagenda de cita por el cliente)"
                rows={4}
              />
            </label>
            {mError && <p className="NV-error">❌ {mError}</p>}
            <div className="NV-modalAcciones">
              <button className="NV-boton" onClick={cerrarModal} disabled={guardando}>Cancelar</button>
              <button
                className="NV-boton NV-botonPrimario"
                onClick={guardarManual}
                disabled={guardando || !mGuia.trim() || !mCausal || !mJust.trim()}
              >
                {guardando ? 'Guardando…' : 'Guardar'}
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
