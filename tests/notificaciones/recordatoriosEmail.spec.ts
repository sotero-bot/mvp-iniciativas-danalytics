/**
 * HU-06 — plantillas es/pt de los recordatorios en `EmailService` (transporte y Prisma mockeados).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { EmailService } from '../../apps/api/src/modules/email/email.service';

const ORIGINAL_BASE = process.env.APP_BASE_URL;
beforeEach(() => { process.env.APP_BASE_URL = 'https://app.example.com/'; });
afterEach(() => { process.env.APP_BASE_URL = ORIGINAL_BASE; });

function build() {
  const transport = { send: vi.fn().mockResolvedValue(undefined) };
  const prisma = {
    notificacionEmail: { create: vi.fn().mockResolvedValue({ id: 'n1' }), update: vi.fn().mockResolvedValue({}) },
  };
  return { service: new EmailService(transport as any, prisma as any), transport, prisma };
}

const refs = { usuarioId: 'u1', programaId: 'p1' };
const prog = { programaId: 'p1', programaNombre: 'Programa <X>' };

type Caso = [string, string, (s: EmailService, locale: 'es' | 'pt') => Promise<void>, string];

const casos: Caso[] = [
  [
    'recordatorio_formularios', 'sendRecordatorioFormularios',
    (s, l) => s.sendRecordatorioFormularios('u@x.com', l, { nombreUsuario: 'Ana', programas: [{ ...prog, formularios: [{ plantillaId: 'f1', nombre: 'Encuesta', tipoFormulario: 'diagnostico_inicial' }] }] }, refs),
    'https://app.example.com/estudiante/formularios/f1',
  ],
  [
    'recordatorio_seguimiento_reto', 'sendRecordatorioSeguimientoReto',
    (s, l) => s.sendRecordatorioSeguimientoReto('u@x.com', l, { nombreUsuario: 'Ana', programas: [{ ...prog, faltantes: ['bitacora'] }] }, refs),
    'https://app.example.com/estudiante/programas/p1/grupo',
  ],
  [
    'recordatorio_entrega_reto', 'sendRecordatorioEntregaReto',
    (s, l) => s.sendRecordatorioEntregaReto('u@x.com', l, { nombreUsuario: 'Ana', programas: [{ ...prog, faltantes: ['presentacion', 'bitacora', 'plantillaProyecto'] }] }, refs),
    'https://app.example.com/estudiante/programas/p1/grupo',
  ],
  [
    'aviso_facilitador_reto_proximo', 'sendAvisoRetoProximo',
    (s, l) => s.sendAvisoRetoProximo('u@x.com', l, { nombreUsuario: 'Fac', programas: [{ ...prog, sesionNumero: 4, diasRestantes: 5 }] }, refs),
    'https://app.example.com/facilitador/programas/p1/grupos',
  ],
  [
    'aviso_facilitador_reto_iniciado', 'sendAvisoRetoIniciado',
    (s, l) => s.sendAvisoRetoIniciado('u@x.com', l, { nombreUsuario: 'Fac', programas: [prog] }, refs),
    'https://app.example.com/facilitador/programas/p1/reto',
  ],
];

describe('EmailService — recordatorios', () => {
  for (const [tipo, metodo, enviar, enlace] of casos) {
    describe(metodo, () => {
      it('registra la notificación con su tipo y soft-refs, y envía al destinatario', async () => {
        const { service, transport, prisma } = build();
        await enviar(service, 'es');
        expect(prisma.notificacionEmail.create.mock.calls[0][0].data).toMatchObject({
          tipo, destinatario: 'u@x.com', usuarioId: 'u1', programaId: 'p1',
        });
        expect(transport.send).toHaveBeenCalledTimes(1);
        expect(transport.send.mock.calls[0][0].to).toBe('u@x.com');
      });

      it('incluye el enlace directo con APP_BASE_URL (sin doble barra)', async () => {
        const { service, transport } = build();
        await enviar(service, 'es');
        expect(transport.send.mock.calls[0][0].html).toContain(`href="${enlace}"`);
      });

      it('asunto y cuerpo distintos en es y pt, con el nombre escapado', async () => {
        const a = build(); await enviar(a.service, 'es');
        const b = build(); await enviar(b.service, 'pt');
        const es = a.transport.send.mock.calls[0][0];
        const pt = b.transport.send.mock.calls[0][0];
        expect(es.subject).not.toBe(pt.subject);
        expect(es.html).not.toBe(pt.html);
        expect(es.html).toContain('Programa &lt;X&gt;');
        expect(pt.html).toContain('Programa &lt;X&gt;');
        expect(pt.html).toMatch(/Olá/);
        expect(es.html).toMatch(/Hola/);
      });

      it('si el transporte falla, deja la fila fallida y relanza', async () => {
        const { service, transport, prisma } = build();
        transport.send.mockRejectedValue(new Error('smtp down'));
        await expect(enviar(service, 'es')).rejects.toThrow('smtp down');
        expect(prisma.notificacionEmail.update.mock.calls[0][0].data.estado).toBe('fallida');
      });
    });
  }

  it('lista los entregables que faltan, traducidos', async () => {
    const { service, transport } = build();
    await service.sendRecordatorioEntregaReto('u@x.com', 'pt', { nombreUsuario: 'Ana', programas: [{ ...prog, faltantes: ['bitacora', 'plantillaProyecto'] }] }, refs);
    const html = transport.send.mock.calls[0][0].html;
    expect(html).toContain('Diário de bordo');
    expect(html).toContain('Modelo do projeto');
    expect(html).not.toContain('Apresentação final');
  });

  it('HU-25 §C: la jornada enlaza al formulario con ?sesionId= y nombra la sesión (es/pt)', async () => {
    const jornada = { plantillaId: 'fb', nombre: 'Evaluación de la jornada', tipoFormulario: 'feedback', sesionId: 's 2', sesionNumero: 2 };
    const a = build();
    await a.service.sendRecordatorioFormularios('u@x.com', 'es', { nombreUsuario: 'Ana', programas: [{ ...prog, formularios: [jornada] }] }, refs);
    const es = a.transport.send.mock.calls[0][0].html;
    expect(es).toContain('href="https://app.example.com/estudiante/formularios/fb?sesionId=s%202"');
    expect(es).toContain('Evaluación de la jornada (Sesión 2)');
    const b = build();
    await b.service.sendRecordatorioFormularios('u@x.com', 'pt', { nombreUsuario: 'Ana', programas: [{ ...prog, formularios: [jornada] }] }, refs);
    expect(b.transport.send.mock.calls[0][0].html).toContain('Evaluación de la jornada (Sessão 2)');
  });

  it('con varios programas el enlace va al listado de programas y se listan todos', async () => {
    const { service, transport } = build();
    await service.sendRecordatorioSeguimientoReto('u@x.com', 'es', {
      nombreUsuario: 'Ana',
      programas: [{ programaId: 'p1', programaNombre: 'Alfa', faltantes: ['bitacora'] }, { programaId: 'p2', programaNombre: 'Beta', faltantes: ['presentacion'] }],
    }, { usuarioId: 'u1' });
    const html = transport.send.mock.calls[0][0].html;
    expect(html).toContain('Alfa');
    expect(html).toContain('Beta');
    expect(html).toContain('href="https://app.example.com/estudiante/programas"');
  });
});
