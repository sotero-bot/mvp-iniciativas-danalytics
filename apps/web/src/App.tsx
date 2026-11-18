import React from 'react';
import { BrowserRouter, Routes, Route, NavLink, Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { EmpresasPage } from './features/organization/EmpresasPage';
import { IniciativasPage } from './features/organization/IniciativasPage';
import { ActividadesPage } from './features/methodology/ActividadesPage';
import { InstanciasPage } from './features/execution/InstanciasPage';
import { InstanciaDetallePage } from './features/execution/InstanciaDetallePage';
import { DashboardPage } from './features/admin/DashboardPage';
import { UsuariosPage } from './features/admin/UsuariosPage';
import { ProgramasPage } from './features/admin/ProgramasPage';
import { MagicLinkConsumePage } from './features/auth/MagicLinkConsumePage';
import { GoogleCallbackPage } from './features/auth/GoogleCallbackPage';

import { RunnerPage } from './features/execution/RunnerPage';
import { EnlaceRunnerPage } from './features/execution/EnlaceRunnerPage';
import { RunnerResultsPage } from './features/execution/RunnerResultsPage';
import { ActividadPasosPage } from './features/methodology/ActividadPasosPage';
import { PlantillasPage } from './features/methodology/PlantillasPage';
import { PlantillaPasosPage } from './features/methodology/PlantillaPasosPage';
import { LanguageSwitcher } from './components/LanguageSwitcher';
import { guardarIdiomaUsuario } from './shared/api/guardarIdioma';
import { SidebarIcon } from './components/SidebarIcon';
import { SidebarProgramasNav, clearProgramasCache } from './components/SidebarProgramasNav';
import { construirEntradasPrograma } from './components/sidebar-programas';
import { ToastHost, toast } from './components/toast-store';
import { HomePage, ROLE_CARDS } from './features/home/HomePage';
import { FacilitadorProgramasPage } from './features/facilitador/ProgramasPage';
import { FacilitadorSesionesPage } from './features/facilitador/SesionesPage';
import { FacilitadorAsistenciaPage } from './features/facilitador/AsistenciaPage';
import { FacilitadorGruposPage } from './features/facilitador/GruposPage';
import { FacilitadorRevisionGrupoPage } from './features/facilitador/RevisionGrupoPage';
import { FacilitadorObservacionesPage } from './features/facilitador/ObservacionesPage';
import { EstudianteProgramasPage } from './features/estudiante/ProgramasPage';
import { EstudianteSesionesPage } from './features/estudiante/SesionesPage';
import { FormularioResponderPage } from './features/estudiante/FormularioResponderPage';
import { EstudianteGrupoPage } from './features/estudiante/GrupoPage';
import { EstudiantePendientesPage } from './features/estudiante/PendientesPage';
import { GrupoRecursoPage } from './features/estudiante/GrupoRecursoPage';
import { GrupoPresentacionPage } from './features/estudiante/GrupoPresentacionPage';
import { FacilitadorResultadosPage } from './features/facilitador/ResultadosPage';
import { FacilitadorRetoPage } from './features/facilitador/RetoPage';
import { FormBuilderPage } from './features/admin/FormBuilderPage';
import { AdminDiagnosticoPage } from './features/admin/AdminDiagnosticoPage';
import { AdminDiagnosticoGlobalPage } from './features/admin/AdminDiagnosticoGlobalPage';
import { AdminAsistenciaPage } from './features/admin/AdminAsistenciaPage';
import { AdminObservacionesPage } from './features/admin/AdminObservacionesPage';
import { AdminNotificacionesPage } from './features/admin/AdminNotificacionesPage';
import { RegistroAccesoPage } from './features/admin/RegistroAccesoPage';
import { PortalProgramasPage } from './features/cliente/PortalProgramasPage';
import { PortalProgramaDetallePage } from './features/cliente/PortalProgramaDetallePage';
import { PortalUsuariosPage } from './features/cliente/PortalUsuariosPage';
import { PortalParticipantesPage } from './features/cliente/PortalParticipantesPage';
import { FacilitadorParticipantesPage } from './features/facilitador/ParticipantesPage';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface CurrentUser {
  id: string;
  nombre: string;
  email: string | null;
  username: string | null;
  empresaId: string | null;
  empresa: { id: string; nombre: string } | null;
  role: { slug: string; nombre: string } | null;
}

// Cache a nivel de módulo para no re-consultar el perfil en cada navegación
// (el Layout se remonta por ruta). Se limpia en logout.
let currentUserCache: CurrentUser | null = null;
export function clearCurrentUserCache() {
  currentUserCache = null;
  clearProgramasCache(); // si no, el siguiente usuario vería los programas del anterior
}

const ADMIN_SLUG = 'danalytics_admin';

interface SessionPayload {
  sub: string;
  role: string | null;
  empresaId: string | null;
  username?: string | null;
  exp?: number; // segundos UNIX (claim estándar del JWT)
}

// Decodifica el rol del JWT de forma SÍNCRONA (sin red), para poder proteger
// las rutas sin parpadeos. La autorización real vive en el backend (RNF-01);
// esto es solo gating de UI/navegación.
// Un token EXPIRADO se trata como "sin sesión": si no, la app seguiría
// renderizando como logueado con un JWT muerto (el backend ya devuelve 401).
function decodeSession(token: string | null): SessionPayload | null {
  if (!token) return null;
  try {
    const part = token.split('.')[1];
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    const payload = JSON.parse(json) as SessionPayload;
    if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function useCurrentUser(): CurrentUser | null {
  const [user, setUser] = React.useState<CurrentUser | null>(currentUserCache);
  React.useEffect(() => {
    if (currentUserCache) {
      setUser(currentUserCache);
      return;
    }
    const token = localStorage.getItem('admin_token');
    if (!token) return;
    let cancelled = false;
    fetch(`${API_URL}/auth/profile`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (data && !cancelled) {
          currentUserCache = data as CurrentUser;
          setUser(currentUserCache);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return user;
}

const Layout = ({ children, onLogout }: { children: React.ReactNode; onLogout: () => void }) => {
  const { t } = useTranslation(['common', 'admin', 'auth']);
  const currentUser = useCurrentUser();
  // Drawer móvil: la sidebar es fija en escritorio y se abre como cajón en <768px.
  // Solo estado de UI; no afecta navegación ni gating (el Layout se remonta por ruta,
  // así que al navegar el cajón se cierra solo).
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  React.useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawerOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);
  const session = decodeSession(localStorage.getItem('admin_token'));
  const role = session?.role ?? null;
  const isAdmin = role === ADMIN_SLUG;
  const inicioPath = isAdmin ? '/admin/inicio' : '/inicio';
  // Los roles con desplegable "Programas" no repiten su tarjeta de programas en el sidebar;
  // el resto de sus tarjetas (p. ej. "Usuarios" del cliente_admin) se conservan.
  const tieneDesplegableProgramas = !!role && construirEntradasPrograma(role, '_').length > 0;
  const roleCards = isAdmin
    ? []
    : (ROLE_CARDS[role ?? ''] ?? []).filter(c => !(tieneDesplegableProgramas && c.icon === 'programas'));

  // Datos del card de usuario: usa el perfil (nombre/rol/empresa reales) cuando cargó;
  // si el fetch aún no volvió o falló (p. ej. token expirado), cae al JWT para que
  // el card NUNCA quede en blanco. Aplica igual a todos los roles, admin incluido.
  const displayName =
    currentUser?.nombre || currentUser?.username || session?.username || currentUser?.email || '—';
  const displayRole =
    currentUser?.role?.nombre || (role ? t(`common:roles.${role}`, { defaultValue: role }) : '');
  const displayEmpresa = currentUser?.empresa?.nombre ?? '';

  return (
    <div className="layout-container">
      {/* Barra superior solo-móvil con botón hamburguesa */}
      <header className="mobile-topbar">
        <button
          type="button"
          className="hamburger"
          aria-label={t('common:a11y.open_menu')}
          aria-controls="app-sidebar"
          aria-expanded={drawerOpen}
          onClick={() => setDrawerOpen(true)}
        >
          ☰
        </button>
        <img src="/logo-simbolo.png" alt="" className="mobile-topbar-logo" />
        <span className="mobile-topbar-title">{t('common:app_name')}</span>
      </header>

      {/* Fondo oscuro del cajón (solo visible en móvil cuando está abierto) */}
      {drawerOpen && (
        <div className="sidebar-overlay" onClick={() => setDrawerOpen(false)} aria-hidden="true" />
      )}

      <aside
        id="app-sidebar"
        className={`sidebar${drawerOpen ? ' sidebar-open' : ''}`}
        aria-label={t('common:a11y.main_navigation')}
        onClick={e => {
          // Cierra el cajón al pulsar un enlace de navegación, pero no al
          // interactuar con el selector de idioma u otros botones internos.
          if (drawerOpen && (e.target as HTMLElement).closest('a')) setDrawerOpen(false);
        }}
      >
        <div className="sidebar-title">
          <img src="/logo-simbolo.png" alt="Danalytics Logo" className="sidebar-logo" />
          <span>{t('common:app_name')}</span>
        </div>

        {/* Inicio */}
        <nav>
          <NavLink to={inicioPath} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <span style={{
              width: 20, height: 20, borderRadius: 0, flexShrink: 0,
              background: 'rgba(255,255,255,0.07)',
              border: '1px solid rgba(255,255,255,0.1)',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              fontSize: '0.7rem',
            }}>⌂</span>
            {t('admin:sidebar.home')}
          </NavLink>
        </nav>

        {/* HU-01: programas del usuario (desplegable). Solo aplica a roles con entradas definidas. */}
        {!isAdmin && tieneDesplegableProgramas && role && <SidebarProgramasNav role={role} />}

        {/* — Secciones por rol NO-admin: navegables si su ruta ya existe — */}
        {!isAdmin && roleCards.length > 0 && (
          <nav style={{ marginTop: '1.25rem' }}>
            {roleCards.map(item => {
              const icono = (
                <span style={{
                  width: 20, height: 20, borderRadius: 0, flexShrink: 0,
                  background: `${item.color}2e`, border: `1px solid ${item.color}55`, color: item.color,
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                }}><SidebarIcon name={item.icon} size={11} /></span>
              );
              return item.to ? (
                <NavLink key={item.key} to={item.to} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
                  {icono}
                  {t(`common:home.cards.${item.key}.title`)}
                </NavLink>
              ) : (
                <div key={item.key} className="nav-item" style={{ cursor: 'default', opacity: 0.55 }} title={t('common:home.coming_soon')}>
                  {icono}
                  {t(`common:home.cards.${item.key}.title`)}
                </div>
              );
            })}
          </nav>
        )}

        {/* — Módulo Decisión IA (solo admin) — */}
        {isAdmin && (<>
        <div className="sidebar-section-label" style={{ marginTop: '1.25rem' }}>{t('admin:sidebar.decision_ia_label')}</div>
        <nav>
          {[
            { num: 1, label: t('admin:sidebar.empresas'), to: '/admin/empresas' },
            { num: 2, label: t('admin:sidebar.iniciativas'), to: '/admin/iniciativas' },
            { num: 3, label: t('admin:sidebar.actividades'), to: '/admin/actividades' },
          ].map(item => (
            <NavLink key={item.to} to={item.to} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
              <span style={{
                width: 20, height: 20, borderRadius: 0, flexShrink: 0,
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid var(--sidebar-border)',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                fontSize: '0.6rem', fontWeight: 800, color: '#FFFFFF',
                letterSpacing: '-0.01em',
              }}>{item.num}</span>
              {item.label}
            </NavLink>
          ))}
          <NavLink to="/admin/instancias" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <span style={{
              width: 20, height: 20, borderRadius: 0, flexShrink: 0,
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid var(--sidebar-border)',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              fontSize: '0.6rem', fontWeight: 800, color: '#FFFFFF',
              letterSpacing: '-0.01em',
            }}>4</span>
            {t('admin:sidebar.ejecuciones')}
          </NavLink>
        </nav>

        {/* — Plantillas (compartidas entre Decisión IA e IA en Acción) — */}
        <div className="sidebar-section-label" style={{ marginTop: '1.25rem' }}>{t('admin:sidebar.plantillas_label')}</div>
        <nav>
          <NavLink to="/admin/plantillas" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <span style={{
              width: 20, height: 20, borderRadius: 0, flexShrink: 0,
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid var(--sidebar-border)', color: '#FFFFFF',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            }}><SidebarIcon name="plantillas" /></span>
            {t('admin:sidebar.plantillas')}
          </NavLink>
          <NavLink to="/admin/formularios" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <span style={{
              width: 20, height: 20, borderRadius: 0, flexShrink: 0,
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid var(--sidebar-border)', color: '#FFFFFF',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            }}><SidebarIcon name="formularios" /></span>
            {t('admin:sidebar.formularios')}
          </NavLink>
        </nav>

        {/* — Módulo IA en Acción — */}
        <div className="sidebar-section-label" style={{ marginTop: '1.25rem' }}>{t('admin:sidebar.ia_en_accion_label')}</div>
        <nav>
          <NavLink to="/admin/programas" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <span style={{
              width: 20, height: 20, borderRadius: 0, flexShrink: 0,
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid var(--sidebar-border)', color: '#FFFFFF',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            }}><SidebarIcon name="programas" /></span>
            {t('admin:sidebar.programas')}
          </NavLink>
          <NavLink to="/admin/observaciones" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <span style={{
              width: 20, height: 20, borderRadius: 0, flexShrink: 0,
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid var(--sidebar-border)', color: '#FFFFFF',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            }}><SidebarIcon name="observaciones" /></span>
            {t('admin:sidebar.observaciones')}
          </NavLink>
        </nav>

        {/* — Gestión (transversal) — */}
        <div className="sidebar-section-label" style={{ marginTop: '1.25rem' }}>{t('admin:sidebar.gestion_label')}</div>
        <nav>
          <NavLink to="/admin/usuarios" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <span style={{
              width: 20, height: 20, borderRadius: 0, flexShrink: 0,
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid var(--sidebar-border)', color: '#FFFFFF',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            }}><SidebarIcon name="usuarios" /></span>
            {t('admin:sidebar.usuarios')}
          </NavLink>
          <NavLink to="/admin/notificaciones" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <span style={{
              width: 20, height: 20, borderRadius: 0, flexShrink: 0,
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid var(--sidebar-border)', color: '#FFFFFF',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            }}><SidebarIcon name="notificaciones" /></span>
            {t('admin:sidebar.notificaciones')}
          </NavLink>
        </nav>

        {/* — Auditoría — */}
        <div className="sidebar-section-label" style={{ marginTop: '1.25rem' }}>{t('admin:sidebar.auditoria_label')}</div>
        <nav>
          <NavLink to="/admin/registro-acceso" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <span style={{
              width: 20, height: 20, borderRadius: 0, flexShrink: 0,
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid var(--sidebar-border)', color: '#FFFFFF',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            }}><SidebarIcon name="registro-acceso" /></span>
            {t('admin:sidebar.registro_acceso')}
          </NavLink>
        </nav>
        </>)}

        <div style={{ marginTop: 'auto', paddingTop: '1rem', borderTop: '1px solid rgba(255,255,255,0.06)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {session && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0.4rem 0.625rem' }}>
              <div style={{
                width: 32, height: 32, borderRadius: '50%', flexShrink: 0,
                background: 'rgba(59,130,246,0.18)', border: '1px solid #3B82F640',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                color: '#3B82F6', fontWeight: 700, fontSize: '0.85rem',
              }}>
                {(displayName || '?').charAt(0).toUpperCase()}
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: '#F1F5F9', fontSize: '0.82rem', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {displayName}
                </div>
                <div style={{ color: '#FFFFFF', fontSize: '0.7rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {displayRole || '—'}{displayEmpresa ? ` · ${displayEmpresa}` : ''}
                </div>
              </div>
            </div>
          )}
          <LanguageSwitcher variant="sidebar" />
          <button
            onClick={onLogout}
            style={{
              display: 'flex', alignItems: 'center', gap: 8,
              width: '100%', padding: '0.5625rem 0.625rem',
              background: 'none', border: 'none', borderRadius: 'var(--radius-sm)',
              color: '#FFFFFF', fontSize: '0.875rem', fontWeight: 500,
              cursor: 'pointer', transition: 'var(--transition)', fontFamily: 'var(--font-family)'
            }}
            onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'rgba(255,255,255,0.06)'; (e.currentTarget as HTMLElement).style.color = '#F1F5F9'; }}
            onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'none'; (e.currentTarget as HTMLElement).style.color = 'var(--sidebar-text)'; }}
          >
            ↩ {t('auth:logout')}
          </button>
        </div>
      </aside>
      <main className="main-content">
        {children}
      </main>
    </div>
  );
};

import { LoginPage } from './features/auth/LoginPage';

// Módulo Decisión IA: vistas donde interviene un agente y el aviso aplica
// (ver sidebar en Layout, sección "Decisión IA"). El login también lo muestra
// porque ahí se anuncia el uso de IA del panel antes de entrar.
const DECISION_IA_PATH_PREFIXES = ['/admin/empresas', '/admin/iniciativas', '/admin/actividades', '/admin/instancias'];

// Links públicos de respuesta a formularios: siempre muestran el aviso, sin
// importar si el navegador tiene una sesión admin abierta (ej. al probar el
// enlace desde el mismo dispositivo del panel).
const PUBLIC_FORM_PATH_PREFIXES = ['/runner'];

function AiDisclaimerFooter({ isAuthenticated }: { isAuthenticated: boolean }) {
  const { t } = useTranslation('common');
  const location = useLocation();
  const isDecisionIaView = DECISION_IA_PATH_PREFIXES.some(prefix => location.pathname.startsWith(prefix));
  const isPublicFormView = PUBLIC_FORM_PATH_PREFIXES.some(prefix => location.pathname.startsWith(prefix));
  const shouldShow = !isAuthenticated || isDecisionIaView || isPublicFormView;

  // En móvil el aviso es un bar fijo al pie: reserva espacio en el contenido
  // para que no tape botones (ver .has-ai-disclaimer-footer en index.css).
  React.useEffect(() => {
    document.body.classList.toggle('has-ai-disclaimer-footer', shouldShow);
    return () => document.body.classList.remove('has-ai-disclaimer-footer');
  }, [shouldShow]);

  if (!shouldShow) return null;
  return (
    <div className="ai-disclaimer-footer">
      <span className="ai-disclaimer-footer-icon">⚠️</span>
      {t('footer.ai_disclaimer')}
    </div>
  );
}


function App() {
  const { t } = useTranslation('auth');
  const [token, setToken] = React.useState<string | null>(localStorage.getItem('admin_token'));
  const session = decodeSession(token);
  const isAuthenticated = !!session; // token presente Y no expirado
  const role = session?.role ?? null;
  const isAdmin = role === ADMIN_SLUG;
  const homePath = isAdmin ? '/admin/inicio' : '/inicio';

  const handleLogin = (newToken: string) => {
    localStorage.setItem('admin_token', newToken);
    setToken(newToken);
    void guardarIdiomaUsuario(); // HU-24 B.3: idioma de los correos
  };

  const clearSession = React.useCallback(() => {
    localStorage.removeItem('admin_token');
    clearCurrentUserCache();
    setToken(null);
  }, []);

  // Logout explícito del usuario (clic en "Cerrar sesión"): confirma con un toast.
  const handleLogout = React.useCallback(() => {
    clearSession();
    toast.success(t('logout_success'));
  }, [clearSession, t]);

  // Sesión expirada: (a) si el JWT en localStorage ya venció al montar, lo
  // limpiamos; (b) cuando una llamada al API devuelve 401 de token, el helper
  // dispara 'auth:session-expired' y aquí cerramos sesión → redirige a login.
  // Esto evita el estado inconsistente "mensaje de sesión expirada pero sigo dentro".
  // No es un logout iniciado por el usuario, así que no mostramos el toast de logout.
  React.useEffect(() => {
    if (token && !decodeSession(token)) clearSession();
    const onExpired = () => clearSession();
    window.addEventListener('auth:session-expired', onExpired);
    return () => window.removeEventListener('auth:session-expired', onExpired);
  }, [token, clearSession]);

  // Ruta solo para danalytics_admin. Sin token → login; con token pero otro rol
  // → redirige a su inicio (bloquea el acceso por URL directa). RNF-01: esto es
  // gating de UI; la autorización efectiva la imponen los guards del backend.
  const AdminRoute = ({ children }: { children: React.ReactNode }) => {
    if (!isAuthenticated) return <LoginPage onLogin={handleLogin} />;
    if (!isAdmin) return <Navigate to="/inicio" replace />;
    return <>{children}</>;
  };

  // Ruta para roles de portal (facilitador/estudiante/cliente). Igual criterio
  // que AdminRoute: sin token → login; con token pero otro rol → a su propio inicio.
  // RNF-01: gating de UI únicamente, la autorización real la imponen los guards del backend.
  const PortalRoute = ({ allow, children }: { allow: string | string[]; children: React.ReactNode }) => {
    const allowed = Array.isArray(allow) ? allow : [allow];
    if (!isAuthenticated) return <LoginPage onLogin={handleLogin} />;
    if (!role || !allowed.includes(role)) return <Navigate to={homePath} replace />;
    return <Layout onLogout={handleLogout}>{children}</Layout>;
  };

  // Inicio general para usuarios autenticados no-admin (dashboard por rol),
  // dentro del Layout con sidebar.
  const HomeRoute = () => {
    const currentUser = useCurrentUser();
    if (!isAuthenticated) return <LoginPage onLogin={handleLogin} />;
    if (isAdmin) return <Navigate to="/admin/inicio" replace />;
    return <Layout onLogout={handleLogout}><HomePage user={currentUser} /></Layout>;
  };

  return (
    <BrowserRouter>
      <ToastHost />
      <AiDisclaimerFooter isAuthenticated={isAuthenticated} />
      <Routes>
        {/* Admin Routes (Protected) */}
        <Route path="/admin/inicio" element={<AdminRoute><Layout onLogout={handleLogout}><DashboardPage /></Layout></AdminRoute>} />
        <Route path="/admin/empresas" element={<AdminRoute><Layout onLogout={handleLogout}><EmpresasPage /></Layout></AdminRoute>} />
        <Route path="/admin/iniciativas" element={<AdminRoute><Layout onLogout={handleLogout}><IniciativasPage /></Layout></AdminRoute>} />
        <Route path="/admin/actividades" element={<AdminRoute><Layout onLogout={handleLogout}><ActividadesPage /></Layout></AdminRoute>} />
        <Route path="/admin/actividades/:id/pasos" element={<AdminRoute><Layout onLogout={handleLogout}><ActividadPasosPage /></Layout></AdminRoute>} />
        <Route path="/admin/plantillas" element={<AdminRoute><Layout onLogout={handleLogout}><PlantillasPage /></Layout></AdminRoute>} />
        <Route path="/admin/plantillas/:id/pasos" element={<AdminRoute><Layout onLogout={handleLogout}><PlantillaPasosPage /></Layout></AdminRoute>} />
        <Route path="/admin/usuarios" element={<AdminRoute><Layout onLogout={handleLogout}><UsuariosPage /></Layout></AdminRoute>} />
        <Route path="/admin/programas" element={<AdminRoute><Layout onLogout={handleLogout}><ProgramasPage /></Layout></AdminRoute>} />
        <Route path="/admin/programas/:id/diagnostico" element={<AdminRoute><Layout onLogout={handleLogout}><AdminDiagnosticoPage /></Layout></AdminRoute>} />
        <Route path="/admin/diagnostico-inicial-global" element={<AdminRoute><Layout onLogout={handleLogout}><AdminDiagnosticoGlobalPage /></Layout></AdminRoute>} />
        <Route path="/admin/programas/:id/asistencia" element={<AdminRoute><Layout onLogout={handleLogout}><AdminAsistenciaPage /></Layout></AdminRoute>} />
        <Route path="/admin/observaciones" element={<AdminRoute><Layout onLogout={handleLogout}><AdminObservacionesPage /></Layout></AdminRoute>} />
        <Route path="/admin/notificaciones" element={<AdminRoute><Layout onLogout={handleLogout}><AdminNotificacionesPage /></Layout></AdminRoute>} />
        <Route path="/admin/formularios" element={<AdminRoute><Layout onLogout={handleLogout}><FormBuilderPage /></Layout></AdminRoute>} />
        <Route path="/admin/registro-acceso" element={<AdminRoute><Layout onLogout={handleLogout}><RegistroAccesoPage /></Layout></AdminRoute>} />
        <Route path="/admin/instancias" element={<AdminRoute><Layout onLogout={handleLogout}><InstanciasPage /></Layout></AdminRoute>} />
        <Route path="/admin/instancias/:id" element={<AdminRoute><Layout onLogout={handleLogout}><InstanciaDetallePage /></Layout></AdminRoute>} />

        {/* Public Runner Routes (No Auth) */}
        <Route path="/runner/enlace/:token" element={<EnlaceRunnerPage />} />
        <Route path="/runner/:token/resultados" element={<RunnerResultsPage />} />
        <Route path="/runner/:token" element={<RunnerPage />} />

        {/* Inicio general para roles no-admin (facilitador/estudiante/cliente) */}
        <Route path="/inicio" element={<HomeRoute />} />

        {/* Portal Facilitador */}
        <Route path="/facilitador/programas" element={<PortalRoute allow="facilitador"><FacilitadorProgramasPage /></PortalRoute>} />
        <Route path="/facilitador/programas/:id/sesiones" element={<PortalRoute allow="facilitador"><FacilitadorSesionesPage /></PortalRoute>} />
        <Route path="/facilitador/programas/:id/grupos" element={<PortalRoute allow="facilitador"><FacilitadorGruposPage /></PortalRoute>} />
        <Route path="/facilitador/programas/:id/grupos/:grupoId/revision" element={<PortalRoute allow="facilitador"><FacilitadorRevisionGrupoPage /></PortalRoute>} />
        <Route path="/facilitador/programas/:id/observaciones" element={<PortalRoute allow="facilitador"><FacilitadorObservacionesPage /></PortalRoute>} />
        <Route path="/facilitador/sesiones/:id/asistencia" element={<PortalRoute allow="facilitador"><FacilitadorAsistenciaPage /></PortalRoute>} />
        <Route path="/facilitador/programas/:id/resultados" element={<PortalRoute allow="facilitador"><FacilitadorResultadosPage /></PortalRoute>} />
        <Route path="/facilitador/programas/:id/participantes" element={<PortalRoute allow="facilitador"><FacilitadorParticipantesPage /></PortalRoute>} />
        <Route path="/facilitador/programas/:id/reto" element={<PortalRoute allow="facilitador"><FacilitadorRetoPage /></PortalRoute>} />

        {/* Portal Estudiante */}
        <Route path="/estudiante/programas" element={<PortalRoute allow="estudiante"><EstudianteProgramasPage /></PortalRoute>} />
        <Route path="/estudiante/programas/:id/sesiones" element={<PortalRoute allow="estudiante"><EstudianteSesionesPage userId={session?.sub ?? ''} /></PortalRoute>} />
        <Route path="/estudiante/programas/:id/pendientes" element={<PortalRoute allow="estudiante"><EstudiantePendientesPage /></PortalRoute>} />
        <Route path="/estudiante/programas/:id/grupo" element={<PortalRoute allow="estudiante"><EstudianteGrupoPage userId={session?.sub ?? ''} /></PortalRoute>} />
        <Route path="/estudiante/formularios/:plantillaId" element={<PortalRoute allow="estudiante"><FormularioResponderPage /></PortalRoute>} />
        <Route path="/estudiante/grupos/:grupoId/bitacora" element={<PortalRoute allow="estudiante"><GrupoRecursoPage recurso="bitacora" /></PortalRoute>} />
        <Route path="/estudiante/grupos/:grupoId/plantilla-proyecto" element={<PortalRoute allow="estudiante"><GrupoRecursoPage recurso="plantilla-proyecto" /></PortalRoute>} />
        <Route path="/estudiante/grupos/:grupoId/presentacion" element={<PortalRoute allow="estudiante"><GrupoPresentacionPage /></PortalRoute>} />

        {/* Portal Cliente (Fase 4, RF-42..45 — solo lectura salvo gestión de usuario_cliente) */}
        <Route path="/portal/programas" element={<PortalRoute allow={['cliente_admin', 'usuario_cliente']}><PortalProgramasPage /></PortalRoute>} />
        <Route path="/portal/programas/:id" element={<PortalRoute allow={['cliente_admin', 'usuario_cliente']}><PortalProgramaDetallePage /></PortalRoute>} />
        <Route path="/portal/programas/:id/participantes" element={<PortalRoute allow={['cliente_admin', 'usuario_cliente']}><PortalParticipantesPage /></PortalRoute>} />
        <Route path="/portal/usuarios" element={<PortalRoute allow="cliente_admin"><PortalUsuariosPage /></PortalRoute>} />

        {/* Public MagicLink consume */}
        <Route path="/auth/link/:token" element={<MagicLinkConsumePage onLogin={handleLogin} />} />

        {/* Google OAuth callback (recibe ?token= del backend) */}
        <Route path="/auth/google/callback" element={<GoogleCallbackPage onLogin={handleLogin} />} />

        {/* Login Route */}
        <Route path="/login" element={isAuthenticated ? <Navigate to={homePath} replace /> : <LoginPage onLogin={handleLogin} />} />

        {/* Root redirect */}
        <Route path="/" element={<Navigate to={isAuthenticated ? homePath : '/login'} replace />} />

        {/* Admin base redirect */}
        <Route path="/admin" element={<Navigate to={homePath} replace />} />

        {/* Default Redirect */}
        <Route path="*" element={<Navigate to={isAuthenticated ? homePath : '/login'} replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
