'use client';
// src/Componentes/FmcAuditoriaModal/index.tsx
//
// (2026-12-14, noche) Visor de auditoría del módulo FMC — compartido por
// Pacientes (visor general) y Divipolas (visor general + historial por
// divipola). Muestra TODA escritura: quién, cuándo, origen INTEGRA/CLIENTE,
// acción y el detalle legible (diff campo a campo / snapshot / resumen).

import { useEffect, useState } from 'react';
import { obtenerAuditoriaFmc } from '@/Funciones/ApiPedidos/apiFmc';
import type { EventoAuditoriaFmc } from '@/Funciones/ApiPedidos/apiFmc';
import '@/Paginas/FmcPacientesP/estilos.css';

/** Fecha-hora de auditoría → legible. Tolerante: el backend puede mandar
 *  'AAAA-MM-DD HH:MM:SS' (sin T), ISO con T, o ISO con offset +00:00 — pegarle
 *  una Z a lo que ya trae offset da «Invalid Date». */
export const fmtFechaHoraFmc = (iso: string) => {
  const s = (iso.includes('T') || iso.includes('+')) ? iso : iso.replace(' ', 'T') + 'Z';
  const d = new Date(s);
  return isNaN(d.getTime()) ? iso : d.toLocaleString('es-CO');
};

/** Detalle legible de un evento de auditoría (diff / resumen / snapshot). */
export const detalleEventoFmc = (ev: EventoAuditoriaFmc): string => {
  if (ev.detalle?.campos?.length) {
    return ev.detalle.campos.map(c => `${c.campo}: ${String(c.valor_anterior ?? '—')} → ${String(c.valor_nuevo ?? '—')}`).join(' · ');
  }
  if (ev.detalle?.resumen) {
    return Object.entries(ev.detalle.resumen).map(([k, v]) => `${k}: ${v}`).join(' · ');
  }
  const snap = ev.detalle?.snapshot as Record<string, any> | undefined;
  if (snap) {
    return `${snap.nombre || snap.municipio || ''} ${snap.cedula ? `(${snap.cedula})` : ''} ${snap.divipola ? `· ${snap.divipola}` : ''} ${snap.fecha_entrega ? '· ' + snap.fecha_entrega : ''}`.trim() || '—';
  }
  return '—';
};

type Props = {
  abierto: boolean;
  titulo: string;
  subtitulo?: string;
  /** 'paciente' | 'programacion' | 'divipola' (vacío = todo). */
  entidad?: string;
  /** Cédula O divipola según la entidad. */
  cedula?: string;
  alCerrar: () => void;
};

const FmcAuditoriaModal: React.FC<Props> = ({ abierto, titulo, subtitulo, entidad, cedula, alCerrar }) => {
  const [eventos, setEventos] = useState<EventoAuditoriaFmc[]>([]);
  const [cargando, setCargando] = useState(false);

  useEffect(() => {
    if (!abierto) return;
    setEventos([]);
    setCargando(true);
    obtenerAuditoriaFmc({ entidad, cedula, limit: 300 })
      .then(res => setEventos(res.items))
      .catch(() => setEventos([]))
      .finally(() => setCargando(false));
  }, [abierto, entidad, cedula]);

  if (!abierto) return null;

  return (
    <div className="FP-overlay" onClick={e => { if (e.target === e.currentTarget) alCerrar(); }}>
      <div className="FP-modal FP-modal--aud">
        <h3>{titulo}</h3>
        {subtitulo && <span className="FP-suave">{subtitulo}</span>}
        <div className="FP-tablaWrap FP-tablaWrap--aud">
          {cargando ? (
            <div className="FP-cargando">Cargando auditoría…</div>
          ) : eventos.length === 0 ? (
            <div className="FP-vacio"><b>Sin eventos registrados.</b></div>
          ) : (
            <table className="FP-tabla">
              <thead><tr><th>Cuándo</th><th>Quién</th><th>Origen</th><th>Acción</th><th>Entidad</th><th>Detalle</th></tr></thead>
              <tbody>
                {eventos.map(ev => (
                  <tr key={ev.id}>
                    <td className="FP-tdFecha">{fmtFechaHoraFmc(ev.fecha)}</td>
                    <td>{ev.actor_nombre || ev.actor_usuario}</td>
                    <td><span className={`FP-chip ${ev.actor_origen === 'CLIENTE' ? 'FP-chip--reprog' : ''}`}>{ev.actor_origen}</span></td>
                    <td><span className={`FP-chip FP-chip--acc-${ev.accion}`}>{ev.accion}</span></td>
                    <td>{ev.entidad}{ev.cedula ? ` · ${ev.cedula}` : ''}</td>
                    <td className="FP-tdDetalle" title={detalleEventoFmc(ev)}>{detalleEventoFmc(ev)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="FP-modalPie">
          <button className="FP-btn" onClick={alCerrar}>Cerrar</button>
        </div>
      </div>
    </div>
  );
};

export default FmcAuditoriaModal;
