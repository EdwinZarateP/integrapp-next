'use client';
import React, { useEffect, useRef, useState } from "react";
import axios from "axios";
import Swal from "sweetalert2";
import Cookies from "js-cookie";
import { FaBolt, FaChevronDown, FaFilePdf, FaRedo, FaShieldAlt, FaSyncAlt, FaUpload } from "react-icons/fa";
import { Vehiculo, EstudioAuto } from "../tipos";
import TarjetaHabeasData from "./TarjetaHabeasData";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL;

const ETIQUETA_ROL: Record<string, string> = {
  conductor: 'Conductor',
  conductor2: 'Conductor 2',
  propietario: 'Propietario',
  tenedor: 'Tenedor',
  dueño_remolque: 'Dueño remolque',
};

const ERRORES_AMABLES: Record<string, string> = {
  configuracion_faltante:
    'El proveedor de estudios (TusDatos) no está configurado en el servidor. Comuníquese con el administrador.',
  placa_invalida:
    'La placa no es válida para la consulta de vehículo del proveedor (requiere exactamente 6 caracteres).',
  cedula_propietario_faltante:
    'Falta la cédula del propietario para consultar el vehículo.',
  'TusDatos no entregó jobid':
    'El proveedor no inició la consulta (fallo transitorio). Reintenta en unos minutos.',
};

/** Extrae el texto legible de la respuesta CRUDA del proveedor que quedó
 *  persistida en error_proveedor (p. ej. "{'error': 'Los datos registrados
 *  no corresponden…'}") — para estudios en error cuyo mensaje venía genérico
 *  antes del fix del 2026-10-09. Solo si ese texto no está ya en `error`. */
const detalleProveedor = (e: EstudioAuto): string => {
  const crudo = e.error_proveedor || '';
  const m = crudo.match(/['"]error['"]\s*:\s*['"]([^'"]+)['"]/);
  const texto = m ? m[1].trim() : '';
  return texto && !(e.error || '').includes(texto) ? texto : '';
};

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** URL del reporte: el PDF ARCHIVADO en el bucket (firmado) si existe;
 *  si no, el endpoint del backend que baja del proveedor Y ARCHIVA (los
 *  reportes de TusDatos expiran — 410 — el histórico no debe morir con
 *  ellos). */
const urlReporte = (e: EstudioAuto, placa: string): string =>
  e.pdf_url || `${API_BASE}/vehiculos/estudios-seguridad/${placa}/pdf/${e.id}`;

/** true mientras queden estudios sin resolver (para el polling). */
const hayEnCurso = (estudios: EstudioAuto[]) =>
  estudios.some(e => e.estado === 'pendiente' || e.estado === 'en_curso');

/* Semáforo del estudio finalizado: categoría del hallazgo de mayor
   severidad que entrega el proveedor (alto|medio|bajo|info|""). */
interface Semanaforo { clase: string; texto: string }

function semaforoEstudio(e: EstudioAuto): Semanaforo {
  if (e.estado === 'error') return { clase: 'rev-est-sem--error', texto: 'Sin resultado' };
  if (e.estado === 'pendiente') return { clase: 'rev-est-sem--espera', texto: 'En cola' };
  if (e.estado === 'en_curso') return { clase: 'rev-est-sem--espera', texto: 'Consultando…' };
  if (e.hallazgo === false) return { clase: 'rev-est-sem--limpio', texto: 'Sin hallazgos' };
  switch ((e.categoria || '').toLowerCase()) {
    case 'alto': return { clase: 'rev-est-sem--alto', texto: 'Hallazgo ALTO' };
    case 'medio': return { clase: 'rev-est-sem--medio', texto: 'Hallazgo MEDIO' };
    case 'bajo': return { clase: 'rev-est-sem--bajo', texto: 'Hallazgo bajo' };
    default: return { clase: 'rev-est-sem--info', texto: 'Con hallazgos' };
  }
}

function tituloEstudio(e: EstudioAuto): string {
  if (e.tipo === 'vehiculo') return `Vehículo · ${e.placa ?? ''}`;
  const prefijo = e.tipo === 'empresa' ? ' (empresa)' : '';
  return ((e.roles ?? []).map(r => ETIQUETA_ROL[r] ?? r).join(' · ') || 'Persona') + prefijo;
}

/** Fecha legible en hora Colombia (el backend guarda UTC naive). */
const fechaLegible = (iso?: string): string => {
  if (!iso) return '—';
  const d = new Date(iso.endsWith('Z') ? iso : `${iso}Z`);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString('es-CO', {
    timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
  });
};

/** Antigüedad del estudio respecto a hoy: "hoy", "hace N días/meses/años". */
const antiguedadLegible = (iso?: string): string => {
  if (!iso) return '—';
  const d = new Date(iso.endsWith('Z') ? iso : `${iso}Z`);
  if (isNaN(d.getTime())) return '—';
  const dias = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (dias <= 0) return 'hoy';
  if (dias === 1) return 'hace 1 día';
  if (dias < 31) return `hace ${dias} días`;
  const meses = Math.floor(dias / 30.44);
  if (meses < 24) return `hace ${meses} ${meses === 1 ? 'mes' : 'meses'}`;
  const anios = Math.floor(meses / 12);
  return `hace ${anios} ${anios === 1 ? 'año' : 'años'}`;
};

/** PDF del estudio cargado manualmente por Seguridad (acumulativo). */
interface DocumentoEstudio {
  url: string;
  fecha?: string;
  nombre?: string;
  /** Quién lo cargó (2026-11-19); adjuntos viejos no lo traen. */
  cargado_por?: string | null;
}

/* Clasificación real de una fuente según lo que devuelve el proveedor
   (más estados que el true/false/"Error" documentado):
   - true  → hallazgo
   - false → consultada, sin hallazgo
   - 'Error' / 'Página no disponible' / otro texto → FALLIDA (reintentable)
   - '' / null → NO APLICÓ a esta consulta (no es un fallo: fuente que no
     se ejecutó para ese tipo de búsqueda). */
type EstadoFuente = 'hallazgo' | 'limpia' | 'fallida' | 'noaplica';

function clasificarFuente(valor: boolean | string | null | undefined): EstadoFuente {
  if (valor === true) return 'hallazgo';
  if (valor === false) return 'limpia';
  if (valor === null || valor === undefined || String(valor).trim() === '') return 'noaplica';
  return 'fallida';
}

const LEYENDA_FUENTES = '⚠ Rojas: fuentes que no estaban disponibles en la consulta (reintentables). Las demás no se listan: el conteo va en el resumen y el detalle en el reporte PDF.';

interface PestanaEstudiosProps {
  veh: Vehiculo;
}

/**
 * Pestaña "Estudios" del panel de detalle: estudios de seguridad
 * automáticos (TusDatos) disparados cuando el vehículo llegó a revisión —
 * uno por cédula única de conductor/tenedor/propietario (roles combinados
 * cuando son la misma persona) + uno por la placa. Mientras haya estudios
 * en cola/curso sondea el backend cada 5 s (una consulta tarda ~1-3 min).
 * La tabla "Historial de estudios" lista TODO lo abrible ordenado por
 * fecha: los PDF cargados manualmente (acumulan, nunca se reemplazan ni
 * se borran) + los reportes automáticos del proveedor.
 */
const PestanaEstudios: React.FC<PestanaEstudiosProps> = ({ veh }) => {
  const [estudios, setEstudios] = useState<EstudioAuto[]>(veh.estudiosSeguridadAuto ?? []);
  const [vigencia, setVigencia] = useState<{ desde?: string; vence?: string } | null>(
    veh.estudiosVigencia ?? null);
  const [historico, setHistorico] = useState<EstudioAuto[]>(
    (veh.historialEstudios ?? []).flatMap(c => c.estudios ?? []));
  const [documentos, setDocumentos] = useState<DocumentoEstudio[]>([]);
  const [detalleAbierto, setDetalleAbierto] = useState<string | null>(null);
  const [subiendoDoc, setSubiendoDoc] = useState(false);
  /** Progreso de la tanda multi-archivo: "Subiendo 2 de 3…". */
  const [progresoSubida, setProgresoSubida] = useState<{ i: number; n: number } | null>(null);
  const [reintentando, setReintentando] = useState<string | null>(null);
  const [reintentandoEstudio, setReintentandoEstudio] = useState<string | null>(null);
  /** Resumen delta (2026-12-10): sujetos de la ficha que NO están en la
   *  corrida vigente (nuevos) vs los heredables sin costo (heredados). */
  const [delta, setDelta] = useState<{ nuevos: number; heredados: number } | null>(null);
  const vivoRef = useRef(true);
  const sondeandoRef = useRef(false);
  const inputDocRef = useRef<HTMLInputElement>(null);

  /** Abre el PDF del estudio: la URL firmada del bucket va directa; el
   *  endpoint del backend se descarga primero para poder mostrar un Swal
   *  claro si el reporte ya expiró en el proveedor (antes: window.open
   *  dejaba ver el JSON crudo del 410). */
  const abrirReporte = async (e: EstudioAuto) => {
    const url = urlReporte(e, veh.placa);
    if (e.pdf_url) {
      window.open(url, '_blank');
      return;
    }
    try {
      const resp = await fetch(url);
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({} as any));
        const detalle = typeof data?.detail === 'string'
          ? data.detail
          : data?.detail?.estado || 'El reporte no está disponible.';
        Swal.fire({
          icon: 'warning',
          title: 'Reporte no disponible',
          html: `${detalle}<br/><br/>Si el estudio ya expiró en el proveedor, usa <b>«Volver a consultar»</b> para regenerarlo (consume una consulta).`,
          confirmButtonColor: '#e67e22',
        });
        return;
      }
      const blob = await resp.blob();
      window.open(URL.createObjectURL(blob), '_blank');
    } catch {
      Swal.fire('Error', 'No se pudo abrir el reporte. Intenta de nuevo.', 'error');
    }
  };

  const cargar = async (): Promise<EstudioAuto[]> => {
    try {
      const res = await axios.get<{
        estudios: EstudioAuto[]; historico: EstudioAuto[]; documentos: DocumentoEstudio[];
        vigencia?: { desde?: string; vence?: string } | null;
        delta?: { nuevos: number; heredados: number } | null;
      }>(`${API_BASE}/vehiculos/estudios-seguridad/${veh.placa}`);
      if (vivoRef.current) {
        setEstudios(res.data.estudios || []);
        setHistorico(res.data.historico || []);
        setDocumentos(res.data.documentos || []);
        setVigencia(res.data.vigencia ?? null);
        setDelta(res.data.delta ?? null);
      }
      return res.data.estudios || [];
    } catch {
      return estudios; // sondeo best-effort: se reintenta en el próximo ciclo
    }
  };

  /** Semáforo de vigencia de la corrida (verde >60 días · ámbar ≤60 · rojo vencida). */
  const semaforoVigencia = (): { clase: string; texto: string } | null => {
    if (!vigencia?.vence) return null;
    const vence = new Date(vigencia.vence.endsWith('Z') ? vigencia.vence : `${vigencia.vence}Z`);
    if (isNaN(vence.getTime())) return null;
    const dias = Math.floor((vence.getTime() - Date.now()) / 86400000);
    const fecha = vence.toLocaleDateString('es-CO', { timeZone: 'America/Bogota' });
    if (dias < 0) return { clase: 'rev-est-sem--alto', texto: `Vencida el ${fecha}` };
    if (dias <= 60) return { clase: 'rev-est-sem--medio', texto: `Vence el ${fecha} (${dias} días)` };
    return { clase: 'rev-est-sem--limpio', texto: `Vigente hasta el ${fecha}` };
  };

  // Polling mientras queden estudios pendiente/en_curso (patrón del portal
  // de estudios: espera → sondea → repite; guard de 10 minutos). Reiniciable
  // (tras disparar manualmente con todo ya resuelto).
  const iniciarSondeo = () => {
    if (sondeandoRef.current) return;
    sondeandoRef.current = true;
    const bucle = async () => {
      const inicio = Date.now();
      while (vivoRef.current && Date.now() - inicio < 10 * 60 * 1000) {
        await esperar(5000);
        if (!vivoRef.current) return;
        const actuales = await cargar();
        if (!hayEnCurso(actuales)) return;
      }
    };
    bucle().finally(() => { sondeandoRef.current = false; });
  };

  useEffect(() => {
    vivoRef.current = true;
    // Carga inmediata (el doc de la bandeja puede venir atrasado) + sondeo
    // mientras haya estudios sin resolver.
    cargar();
    if (hayEnCurso(estudios)) iniciarSondeo();
    return () => { vivoRef.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [veh.placa]);

  /** Re-disparo manual (consume consultas del proveedor). */
  const disparar = async () => {
    const ok = await Swal.fire({
      title: '¿Volver a consultar los estudios?',
      html: `Se relanzan los estudios de seguridad de <b>${veh.placa}</b> (cédulas de conductor, tenedor y propietario deduplicadas + placa).<br><br><small>Consume consultas del proveedor externo (TusDatos) y tarda entre 1 y 3 minutos. Los resultados anteriores quedan en el historial.</small>`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Sí, consultar',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#00a5b5',
    });
    if (!ok.isConfirmed) return;
    try {
      // `usuario` (2026-10-21): queda sellado en cada estudio para que el
      // historial muestre QUIÉN disparó la corrida (o si fue automática).
      await axios.post(
        `${API_BASE}/vehiculos/estudios-seguridad/${veh.placa}/disparar`,
        null,
        { params: { usuario: Cookies.get("seguridadNombre") || undefined } });
      await cargar();
      iniciarSondeo();
      Swal.fire({ title: 'Estudios en curso', text: 'Los resultados aparecen automáticamente en unos minutos.', icon: 'success', timer: 2500, showConfirmButton: false });
    } catch (err: any) {
      Swal.fire('No se pudieron disparar', err?.response?.data?.detail || 'Error de conexión con el servidor.', 'error');
    }
  };

  /** (2026-12-10) CORRIDA DELTA: consulta SOLO los sujetos que cambió la
   *  ficha (p. ej. el conductor recién reemplazado) y hereda sin costo los
   *  estudios finalizados vigentes del resto. ~1 consulta por actor nuevo,
   *  en vez de re-pagar toda la corrida. */
  const dispararDelta = async () => {
    if (!delta) return;
    const ok = await Swal.fire({
      title: '¿Consultar solo lo nuevo?',
      html: `Se consulta <b>${delta.nuevos} sujeto(s)</b> de la ficha que no están en la
             corrida vigente; los otros <b>${delta.heredados}</b> estudios finalizados se
             heredan tal cual (sin costo, marcados ♻️).<br><br>
             <small>Caso típico: cambió el conductor y solo falta SU estudio. Consume ~1
             consulta por sujeto nuevo y tarda 1-3 minutos; la corrida anterior queda en
             el historial.</small>`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: '⚡ Sí, consultar lo nuevo',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#00a5b5',
    });
    if (!ok.isConfirmed) return;
    try {
      const { data } = await axios.post(
        `${API_BASE}/vehiculos/estudios-seguridad/${veh.placa}/disparar`,
        null,
        { params: { usuario: Cookies.get('seguridadNombre') || undefined, delta: true } });
      await cargar();
      iniciarSondeo();
      Swal.fire({ title: 'Corrida delta en curso', text: data?.message || 'El avance aparece automáticamente en unos minutos.', icon: 'success', timer: 3500, showConfirmButton: false });
    } catch (err: any) {
      Swal.fire('No se pudo disparar', err?.response?.data?.detail || 'Error de conexión con el servidor.', 'error');
    }
  };

  /** Reintenta UNA consulta fallida (2026-10-09): relanza SOLO ese sujeto
   *  ante el proveedor, sin tocar los demás estudios de la corrida (a
   *  diferencia de «Volver a consultar», que re-consulta TODO con force). */
  const reintentarConsulta = async (e: EstudioAuto) => {
    setReintentandoEstudio(e.id);
    try {
      const fd = new FormData();
      fd.append('estudio_id', e.id);
      const { data } = await axios.post(
        `${API_BASE}/vehiculos/estudios-seguridad/${veh.placa}/reintentar-estudio`,
        fd, { timeout: 240000 });
      await cargar();
      iniciarSondeo();
      if (data?.estudio?.estado === 'finalizado') {
        Swal.fire({ title: 'Estudio recuperado', text: 'La consulta se reintentó y finalizó correctamente.', icon: 'success', timer: 2500, showConfirmButton: false });
      } else {
        Swal.fire('El estudio sigue fallando', data?.message || 'El proveedor volvió a rechazar la consulta — revisa el mensaje de la tarjeta.', 'error');
      }
    } catch (err: any) {
      Swal.fire('No se pudo reintentar', err?.response?.data?.detail || 'Error de conexión con el servidor.', 'error');
    } finally {
      setReintentandoEstudio(null);
    }
  };

  /** (2026-11-18) REDISPARO INDIVIDUAL por actor: re-consulta SOLO a este
   *  sujeto con force (re-consulta real) — misma semántica que «Volver a
   *  consultar» pero sin pagar los demás estudios de la corrida. Fire-and-
   *  forget: el avance se sigue con el polling de la pestaña. */
  const redispararEstudio = async (e: EstudioAuto) => {
    const ok = await Swal.fire({
      title: `¿Redisparar el estudio de ${tituloEstudio(e)}?`,
      html: `Se re-consulta <b>solo a este actor</b> con los datos actuales de la ficha
             (re-consulta real: consume ~1 consulta del proveedor). Los demás
             estudios de la corrida no se tocan.<br><br>
             <small>Útil p. ej. cuando cambió el conductor y solo falta SU estudio, o para
             refrescar a un solo actor sin volver a pagar todos.</small>`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: '🔁 Redisparar',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#00a5b5',
    });
    if (!ok.isConfirmed) return;
    try {
      const fd = new FormData();
      fd.append('estudio_id', e.id);
      const { data } = await axios.post(
        `${API_BASE}/vehiculos/estudios-seguridad/${veh.placa}/redisparar`,
        fd, { params: { usuario: Cookies.get('seguridadNombre') || undefined } });
      await cargar();
      iniciarSondeo();
      Swal.fire({ title: 'Estudio redisparado', text: data?.message || 'El avance aparece en la tarjeta en unos minutos.', icon: 'success', timer: 2500, showConfirmButton: false });
    } catch (err: any) {
      Swal.fire('No se pudo redisparar', err?.response?.data?.detail || 'Error de conexión con el servidor.', 'error');
    }
  };

  /** Reintenta SOLO las fuentes que quedaron en Error de un estudio
   *  finalizado (el proveedor relanza esas fuentes sobre el mismo reporte). */
  const reintentarFallidas = async (e: EstudioAuto) => {
    setReintentando(e.id);
    try {
      const fd = new FormData();
      fd.append('estudio_id', e.id);
      await axios.post(
        `${API_BASE}/vehiculos/estudios-seguridad/${veh.placa}/reintentar-fuentes`,
        fd, { timeout: 240000 });
      await cargar();
      Swal.fire({ title: 'Fuentes reintentadas', text: 'El resultado se actualizó con las fuentes recuperadas.', icon: 'success', timer: 2200, showConfirmButton: false });
    } catch (err: any) {
      Swal.fire('No se pudieron reintentar', err?.response?.data?.detail || 'Error de conexión con el servidor.', 'error');
    } finally {
      setReintentando(null);
    }
  };

  /** Carga de PDFs de estudio (2026-10-06: uno o VARIOS en la misma tanda):
   *  suben secuencialmente y ACUMULAN en el historial del vehículo — nada
   *  se reemplaza ni se borra. */
  const subirDocumentos = async (archivos: File[]) => {
    setSubiendoDoc(true);
    const fallidos: { nombre: string; motivo: string }[] = [];
    for (let idx = 0; idx < archivos.length; idx++) {
      setProgresoSubida({ i: idx + 1, n: archivos.length });
      try {
        const fd = new FormData();
        fd.append('placa', veh.placa);
        fd.append('archivo', archivos[idx]);
        // Quién carga el adjunto (2026-11-19): se sella en el documento para
        // la columna «Disparado por» del Historial (mismo sello que los disparos).
        fd.append('editado_por', Cookies.get('seguridadNombre') || '');
        await axios.put(`${API_BASE}/vehiculos/subir-estudio-seguridad`, fd);
      } catch (err: any) {
        fallidos.push({
          nombre: archivos[idx].name,
          motivo: err?.response?.data?.detail || 'Error al subir el archivo.',
        });
      }
    }
    setProgresoSubida(null);
    setSubiendoDoc(false);
    if (inputDocRef.current) inputDocRef.current.value = '';
    await cargar(); // la tabla gana las filas nuevas con su fecha
    const exitosos = archivos.length - fallidos.length;
    if (!fallidos.length) {
      Swal.fire({
        title: archivos.length === 1 ? 'Estudio cargado' : `${exitosos} estudios cargados`,
        text: archivos.length === 1
          ? 'El documento quedó en el historial del vehículo.'
          : 'Todos los documentos quedaron en el historial del vehículo.',
        icon: 'success', timer: 2200, showConfirmButton: false,
      });
    } else {
      Swal.fire({
        title: `${exitosos} de ${archivos.length} cargados`,
        html: fallidos.map(f => `<b>${f.nombre}</b>: ${f.motivo}`).join('<br/>'),
        icon: exitosos ? 'warning' : 'error',
        confirmButtonColor: '#00a5b5',
      });
    }
  };

  return (
    <div className="rev-detalle-scroll">
      {/* ── Acciones: re-consultar + cargar PDF (acumulativo) ── */}
      <div className="rev-est-acciones-card">
        <div className="rev-est-titulo">
          <strong>Estudio de seguridad del vehículo</strong>
          <span className="rev-est-id">
            Consulta automática por cédulas de las figuras + placa · los PDF cargados y los reportes quedan en el historial (puedes seleccionar varios a la vez)
          </span>
        </div>
        <div className="rev-est-acciones">
          {(() => {
            const sem = semaforoVigencia();
            return sem ? <span className={`rev-est-sem ${sem.clase}`}>{sem.texto}</span> : null;
          })()}
          {delta && delta.nuevos > 0 && delta.heredados > 0 && (
            <button
              className="rev-est-btn-fuentes"
              onClick={dispararDelta}
              title="Consulta SOLO los sujetos que cambió la ficha; los estudios vigentes del resto se heredan sin costo"
            >
              <FaBolt /> Consultar solo lo nuevo ({delta.nuevos})
            </button>
          )}
          <button className="rev-est-btn-fuentes" onClick={disparar} title="Relanza las consultas al proveedor">
            <FaRedo /> Volver a consultar
          </button>
          <button className="rev-est-btn-pdf" onClick={() => inputDocRef.current?.click()} disabled={subiendoDoc}>
            <FaUpload />{' '}
            {subiendoDoc
              ? (progresoSubida ? `Subiendo ${progresoSubida.i} de ${progresoSubida.n}…` : 'Subiendo…')
              : 'Cargar estudio (PDF)'}
          </button>
          <input
            ref={inputDocRef}
            type="file"
            accept="application/pdf,image/*"
            multiple
            hidden
            onChange={(e) => {
              const archivos = Array.from(e.target.files ?? []);
              if (archivos.length) subirDocumentos(archivos);
            }}
          />
        </div>
      </div>

      {!estudios.length ? (
        <div className="rev-est-vacio">
          <FaShieldAlt className="rev-est-vacio-icono" />
          <p>Este vehículo aún no tiene estudios de seguridad automáticos.</p>
          <small>
            Se disparan solos cuando el conductor envía el vehículo a revisión
            (cédulas de conductor, tenedor y propietario + placa), o manualmente
            con el botón «Volver a consultar».
          </small>
        </div>
      ) : (
        <div className="rev-est-lista">
          {estudios.map(e => {
            const sem = semaforoEstudio(e);
            const abierto = detalleAbierto === e.id;
            const fuentes = Object.entries(e.fuentes ?? {});
            const estados = fuentes.map(([k, v]) => [k, clasificarFuente(v)] as const);
            const conHallazgo = estados.filter(([, s]) => s === 'hallazgo').length;
            const fallidas = estados.filter(([, s]) => s === 'fallida').length;
            const noAplican = estados.filter(([, s]) => s === 'noaplica').length;
            return (
              <div key={e.id} className="rev-est-card">
                <div className="rev-est-cab">
                  <div className="rev-est-titulo">
                    <strong>{tituloEstudio(e)}</strong>
                    <span className="rev-est-id">
                      {e.tipo === 'vehiculo'
                        ? `Estudio de vehículo · placa ${e.placa}`
                        : e.tipo === 'empresa'
                          ? `Validación de empresa · NIT ${e.nit}`
                          : `Cédula ${e.cedula}`}
                    </span>
                  </div>
                  <span className={`rev-est-sem ${sem.clase}`}>
                    {(e.estado === 'pendiente' || e.estado === 'en_curso') && (
                      <span className="rev-est-spinner" aria-hidden="true" />
                    )}
                    {sem.texto}
                  </span>
                </div>

                {e.estado === 'error' && (
                  <>
                    <p className="rev-est-error">
                      {ERRORES_AMABLES[e.error || ''] || e.error || 'La consulta no pudo completarse.'}
                    </p>
                    {detalleProveedor(e) && (
                      <p className="rev-est-error rev-est-error--detalle">
                        {detalleProveedor(e)}
                      </p>
                    )}
                    <div className="rev-est-acciones">
                      <button
                        className="rev-est-btn-fuentes"
                        onClick={() => reintentarConsulta(e)}
                        disabled={reintentandoEstudio === e.id}
                        title="Relanza ante el proveedor SOLO esta consulta (los demás estudios no se tocan)"
                      >
                        <FaRedo className={reintentandoEstudio === e.id ? 'rev-est-girando' : ''} />
                        {reintentandoEstudio === e.id ? 'Reintentando… puede tardar 1-3 min' : 'Reintentar esta consulta'}
                      </button>
                      <button
                        className="rev-est-btn-fuentes"
                        onClick={() => redispararEstudio(e)}
                        title="Re-consulta REAL (force) solo a este actor — consume ~1 consulta"
                      >
                        <FaRedo /> Redisparar
                      </button>
                    </div>
                  </>
                )}

                {e.estado === 'finalizado' && (
                  <div className="rev-est-resumen">
                    {e.reutilizado_delta ? (
                      <span className="rev-est-reutilizado">
                        ♻️ Heredado de la corrida anterior de esta placa (vigente, sin nueva consulta)
                      </span>
                    ) : e.reutilizado_de ? (
                      <span className="rev-est-reutilizado">
                        ♻️ Estudio reutilizado de la placa {e.reutilizado_de} (vigente, sin nueva consulta)
                      </span>
                    ) : e.hallazgo === false ? (
                      <span>Ninguna fuente registró hallazgos para este sujeto.</span>
                    ) : (
                      <span>
                        {conHallazgo} fuente{conHallazgo !== 1 ? 's' : ''} con hallazgo
                        {fallidas > 0 && ` · ${fallidas} sin respuesta`}
                        {noAplican > 0 && ` · ${noAplican} no aplicaron`}
                        {e.categoria && ` · categoría ${e.categoria.toUpperCase()}`}
                      </span>
                    )}
                    <div className="rev-est-acciones">
                      <button
                        className="rev-est-btn-fuentes"
                        onClick={() => redispararEstudio(e)}
                        title="Re-consulta REAL (force) solo a este actor — consume ~1 consulta; los demás estudios no se tocan"
                      >
                        <FaRedo /> Redisparar
                      </button>
                      {e.reporte_id && (
                        <button
                          className="rev-est-btn-pdf"
                          onClick={() => abrirReporte(e)}
                        >
                          <FaFilePdf /> Ver reporte PDF
                        </button>
                      )}
                      {fallidas > 0 && e.reporte_id && e.tipo !== 'vehiculo' && (
                        <button
                          className="rev-est-btn-fuentes"
                          onClick={() => reintentarFallidas(e)}
                          disabled={reintentando === e.id}
                          title="Relanza ante el proveedor solo las fuentes que fallaron (mismo reporte)"
                        >
                          <FaSyncAlt className={reintentando === e.id ? 'rev-est-girando' : ''} />
                          {reintentando === e.id ? 'Reintentando…' : `Reintentar fuentes fallidas (${fallidas})`}
                        </button>
                      )}
                      {fallidas > 0 && (
                        <button
                          className="rev-est-btn-fuentes"
                          onClick={() => setDetalleAbierto(abierto ? null : e.id)}
                        >
                          Fuentes sin respuesta ({fallidas}) <FaChevronDown className={abierto ? 'rev-est-chevron--abierto' : ''} />
                        </button>
                      )}
                    </div>
                    {abierto && (
                      <>
                        <ul className="rev-est-fuentes">
                          {estados.filter(([, estado]) => estado === 'fallida').map(([fuente]) => (
                            <li key={fuente} className="rev-est-fuente rev-est-fuente--caida"
                                title="La fuente no estaba disponible al momento de la consulta">
                              <span className="rev-est-fuente-marca">⚠</span>
                              {fuente}
                            </li>
                          ))}
                        </ul>
                        <small className="rev-est-leyenda">{LEYENDA_FUENTES}</small>
                      </>
                    )}
                  </div>
                )}

                {(e.estado === 'pendiente' || e.estado === 'en_curso') && (
                  <p className="rev-est-espera">
                    Consultando en el proveedor… una consulta tarda entre 1 y 3 minutos;
                    la pestaña se actualiza sola.
                  </p>
                )}

                {/* ⚖️ Evidencia de habeas data del sujeto (auditoría legal):
                    con acciones de envío/papel si no tiene autorización. */}
                {e.tipo === 'persona' && e.cedula && <TarjetaHabeasData cedulas={[e.cedula]} veh={veh} />}
              </div>
            );
          })}
        </div>
      )}

      {/* ── Historial: TODO lo abrible — PDFs cargados manualmente (acumulan)
          + reportes automáticos (corridas anteriores + vigente), del más
          reciente al más antiguo ── */}
      {(() => {
        interface Fila {
          key: string; fecha?: string; sujeto: string; sub?: string;
          semClase: string; semTexto: string; url: string;
          /** Estudio automático (apertura con manejo de expiración). */
          estudio?: EstudioAuto;
          /** Quién disparó la corrida (2026-10-21): 'Automático' | usuario | '—'. */
          origen?: string;
          /** true = corrida manual de un usuario de Seguridad. */
          origenManual?: boolean;
        }
        const filas: Fila[] = [];
        documentos.forEach((d, i) => {
          filas.push({
            key: `doc-${d.fecha ?? i}`,
            fecha: d.fecha,
            sujeto: 'Documento del estudio',
            sub: d.nombre || 'PDF cargado manualmente',
            semClase: 'rev-est-sem--info', semTexto: 'Adjunto',
            url: d.url,
            // Quién adjuntó el PDF (2026-11-19); los cargados antes no
            // traen sello → '—'.
            origen: d.cargado_por || '—',
          });
        });
        // Corrida delta (2026-12-10): un estudio HEREDADO ya vive en el
        // historial (la corrida archivada) con el mismo reporte_id → no se
        // lista dos veces.
        const reportesHistorico = new Set(
          historico.map(h => h.reporte_id).filter(Boolean) as string[]);
        const vigentes = estudios.filter(
          e => e.estado === 'finalizado' && e.reporte_id &&
               !(e.reutilizado_delta && reportesHistorico.has(e.reporte_id!)));
        [...historico, ...vigentes]
          .filter(e => e.reporte_id)
          .forEach(e => {
            const sem = semaforoEstudio({ ...e, estado: 'finalizado' });
            const manual = e.canal === 'manual';
            filas.push({
              key: `${e.id ?? ''}-${e.reporte_id}`,
              fecha: e.finalizado_en || e.iniciado_en,
              sujeto: tituloEstudio(e),
              sub: e.tipo === 'vehiculo' ? `placa ${e.placa}`
                : e.tipo === 'empresa' ? `NIT ${e.nit}` : `CC ${e.cedula}`,
              semClase: sem.clase, semTexto: sem.texto,
              url: urlReporte(e, veh.placa),
              estudio: e,
              // Corridas previas al 2026-10-21 no traen sello: '—'.
              origen: e.canal ? (manual ? (e.disparado_por || 'Seguridad') : 'Automático (plataforma)') : '—',
              origenManual: manual,
            });
          });
        filas.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
        if (!filas.length) return null;
        return (
          <div className="rev-est-historial">
            <h4>Historial de estudios</h4>
            {/* Wrapper con scroll horizontal: la tabla es min-width 980px y en
                celulares debe desplazarse DENTRO del contenedor, no desbordarlo
                (mismo patrón de las tablas de /revision/alta). */}
            <div className="rev-tabla-wrap">
              <table className="rev-est-tabla">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Antigüedad</th>
                    <th>Sujeto</th>
                    <th>Resultado</th>
                    <th>Disparado por</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {filas.map(f => (
                    <tr key={f.key}>
                      <td className="rev-est-tabla-fecha">{f.fecha ? fechaLegible(f.fecha) : '—'}</td>
                      <td className="rev-est-tabla-antiguedad">{antiguedadLegible(f.fecha)}</td>
                      <td>
                        {f.sujeto}
                        {f.sub && <span className="rev-est-tabla-id">{f.sub}</span>}
                      </td>
                      <td><span className={`rev-est-sem ${f.semClase}`}>{f.semTexto}</span></td>
                      <td>
                        {f.origenManual ? (
                          <span className="rev-est-origen rev-est-origen--manual" title="Corrida disparada manualmente">{f.origen}</span>
                        ) : (
                          <span className="rev-est-origen" title={f.origen === 'Automático (plataforma)' ? 'Se disparó solo al pasar a revisión / re-revisión' : undefined}>{f.origen ?? '—'}</span>
                        )}
                      </td>
                      <td>
                        <button
                          className="rev-est-btn-tabla"
                          onClick={() => (f.estudio ? abrirReporte(f.estudio) : window.open(f.url, '_blank'))}
                          title="Abrir el documento"
                        >
                          <FaFilePdf /> Abrir
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      <div className="rev-est-pie">
        <button className="rev-est-btn-reintentar" onClick={() => { cargar(); }}>
          <FaRedo /> Actualizar
        </button>
        <small>
          Estudios provistos por el proveedor externo (TusDatos). El reporte PDF
          completo se abre en una pestaña nueva.
        </small>
      </div>
    </div>
  );
};

export default PestanaEstudios;
