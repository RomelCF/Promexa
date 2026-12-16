"use client";

import BrandLogo from '@/components/brand/BrandLogo';
import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { ReportQueueItem, reportsRequest } from "@/lib/reports";

export default function ModeracionReportesPage() {
  const { user, token, isLoading, logout } = useAuth();
  const router = useRouter();

  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<"todos" | "post" | "product">("todos");
  const [queue, setQueue] = useState<ReportQueueItem[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (mounted && !isLoading) {
      if (!user) {
        router.replace("/login");
      } else if (user.role !== "ADMIN") {
        router.replace("/");
      }
    }
  }, [mounted, user, isLoading, router]);

  const handleLogout = () => {
    logout();
    router.replace("/login");
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 3500);
  };

  const loadQueue = useCallback(async () => {
    setLoadError("");
    try {
      setQueue(await reportsRequest<ReportQueueItem[]>("/admin", token));
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "No se pudo cargar la bandeja");
    }
  }, [token]);

  useEffect(() => {
    if (mounted && user?.role === "ADMIN") loadQueue();
  }, [mounted, user?.role, loadQueue]);

  const resolve = async (item: ReportQueueItem, action: "dismiss" | "remove") => {
    const label = item.targetType === "post" ? "la publicación" : "el producto";
    if (action === "remove" && !window.confirm(`¿Eliminar ${label}? Esta acción no se puede deshacer.`)) return;
    const key = `${item.targetType}:${item.targetId}`;
    setBusyKey(key);
    try {
      await reportsRequest(`/admin/${item.targetType}/${encodeURIComponent(item.targetId)}/${action}`, token, { method: "PATCH" });
      setQueue((prev) => (prev ?? []).filter((q) => `${q.targetType}:${q.targetId}` !== key));
      showToast(action === "remove" ? `Se eliminó ${label} y se cerraron sus denuncias.` : "Denuncias descartadas.");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "No se pudo resolver la denuncia");
    } finally {
      setBusyKey("");
    }
  };

  const visible = (queue ?? []).filter((q) => activeTab === "todos" || q.targetType === activeTab);
  const count = (type: "post" | "product") => (queue ?? []).filter((q) => q.targetType === type).length;

  if (!mounted || isLoading || !user || user.role !== "ADMIN") {
    return (
      <div className="w-full min-h-screen flex flex-col items-center justify-center bg-[#f8f9ff]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-primary text-white flex items-center justify-center font-bold text-xl shadow-md animate-pulse">
            P
          </div>
          <div className="flex items-center gap-2 text-primary font-medium text-body-md">
            <span className="material-symbols-outlined animate-spin text-[20px]">
              sync
            </span>
            <span>Cargando bandeja de moderación...</span>
          </div>
        </div>
      </div>
    );
  }

  const adminDisplayName = user.name || "adminpromexa";

  return (
    <div className="relative min-h-screen bg-surface text-on-surface font-body-md">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-[999] bg-[#121c2a] text-white px-4 py-3 rounded-xl shadow-2xl flex items-center gap-3 border border-white/10 animate-fadeIn">
          <span className="material-symbols-outlined text-[#16A34A] text-[20px]">
            check_circle
          </span>
          <span className="font-label-md text-sm">{toastMessage}</span>
          <button
            onClick={() => setToastMessage(null)}
            className="text-gray-400 hover:text-white ml-2 text-sm"
          >
            ✕
          </button>
        </div>
      )}

      <aside className="fixed left-0 top-0 h-full w-72 bg-surface-container-lowest z-50 flex flex-col shadow-[0_1px_8px_rgba(0,0,0,0.04)]">
        <div className="h-16 px-space-lg flex items-center justify-between bg-surface-container-lowest">
          <div className="flex items-center gap-space-sm">
            <BrandLogo priority />
            <div className="flex flex-col">
              <span className="font-headline-sm text-headline-sm text-primary tracking-tight">
                PROMEXA
              </span>
              <span className="font-caption text-caption text-on-surface-variant font-medium uppercase tracking-wider">
                Admin Backoffice
              </span>
            </div>
          </div>
          <span className="px-space-xs py-0.5 rounded-full bg-surface-container text-on-surface font-label-sm text-label-sm">
            v1.4.2
          </span>
        </div>
        <div className="px-space-md py-space-sm">
          <div className="px-space-sm py-1.5 rounded-lg bg-surface-container-low flex items-center justify-between">
            <span className="font-caption text-caption text-on-surface-variant uppercase tracking-wider">
              Entorno
            </span>
            <span className="flex items-center gap-1.5 font-label-sm text-label-sm text-primary font-medium">
              <span className="w-2 h-2 rounded-full bg-primary"></span>
              Producción TLS
            </span>
          </div>
        </div>
        <nav
          className="flex-1 px-space-sm py-space-sm space-y-1 overflow-y-auto"
          data-active-classes="bg-primary-container text-on-primary font-body-md-medium"
        >
          <div className="px-space-sm pt-space-xs pb-1 font-caption text-caption uppercase tracking-wider text-outline">
            Plataforma & Supervisión
          </div>
          <Link
            href="/admin"
            className="flex items-center justify-between px-space-md py-2.5 rounded-lg text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-colors"
          >
            <div className="flex items-center gap-space-sm">
              <span className="material-symbols-outlined text-[20px]">
                dashboard
              </span>
              <span className="font-body-md text-body-md">Dashboard</span>
            </div>
          </Link>
          <a
            className="flex items-center justify-between px-space-md py-2.5 rounded-lg text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-colors"
            href="/admin"
          >
            <div className="flex items-center gap-space-sm">
              <span className="material-symbols-outlined text-[20px]">
                verified_user
              </span>
              <span className="font-body-md text-body-md">
                Verificación de Negocios
              </span>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-secondary-fixed text-on-secondary-fixed font-label-sm text-label-sm font-semibold">
              14
            </span>
          </a>
          <Link
            aria-current="page"
            href="/admin/moderacion-y-reportes"
            className="flex items-center justify-between px-space-md py-2.5 rounded-lg transition-colors bg-primary-container text-on-primary font-body-md-medium"
          >
            <div className="flex items-center gap-space-sm">
              <span className="material-symbols-outlined text-[20px]">
                warning
              </span>
              <span className="font-body-md text-body-md">
                Moderación & Reportes
              </span>
            </div>
            {!!queue?.length && (
              <span className="px-2 py-0.5 rounded-full bg-error text-on-error font-label-sm text-label-sm font-semibold">
                {queue.length}
              </span>
            )}
          </Link>
          <a
            className="flex items-center justify-between px-space-md py-2.5 rounded-lg text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-colors"
            href="/admin"
          >
            <div className="flex items-center gap-space-sm">
              <span className="material-symbols-outlined text-[20px]">
                description
              </span>
              <span className="font-body-md text-body-md">
                Detalle de Solicitud RUC
              </span>
            </div>
          </a>
          <div className="px-space-sm pt-space-md pb-1 font-caption text-caption uppercase tracking-wider text-outline">
            Sistemas & Contenido
          </div>
          <a
            className="flex items-center justify-between px-space-md py-2.5 rounded-lg text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-colors"
            href="/admin"
          >
            <div className="flex items-center gap-space-sm">
              <span className="material-symbols-outlined text-[20px]">
                pulse_alert
              </span>
              <span className="font-body-md text-body-md">
                Auditoría & Salud
              </span>
            </div>
            <span className="flex items-center gap-1 font-caption text-caption text-secondary font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-secondary"></span>OK
            </span>
          </a>
          <Link
            className="flex items-center justify-between px-space-md py-2.5 rounded-lg text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-colors"
            href="/admin/gestion-de-usuarios"
          >
            <div className="flex items-center gap-space-sm">
              <span className="material-symbols-outlined text-[20px]">
                group
              </span>
              <span className="font-body-md text-body-md">
                Gestión de Usuarios
              </span>
            </div>
          </Link>
          <a
            className="flex items-center justify-between px-space-md py-2.5 rounded-lg text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-colors"
            href="/admin"
          >
            <div className="flex items-center gap-space-sm">
              <span className="material-symbols-outlined text-[20px]">
                inventory_2
              </span>
              <span className="font-body-md text-body-md">
                Gestión de Contenido
              </span>
            </div>
          </a>
        </nav>
        <div className="p-space-md bg-surface-container-low">
          <div className="flex items-center gap-space-sm">
            <div className="w-8 h-8 rounded-full bg-primary flex items-center justify-center">
              <span className="material-symbols-outlined text-on-primary text-[18px]">
                person
              </span>
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-label-md text-label-md text-on-surface truncate">
                {adminDisplayName}
              </div>
              <div className="font-caption text-caption text-on-surface-variant truncate">
                Superadmin
              </div>
            </div>
            <button
              onClick={handleLogout}
              title="Cerrar sesión"
              className="p-1.5 text-on-surface-variant hover:text-error transition-colors rounded-lg hover:bg-surface-container flex items-center justify-center"
            >
              <span className="material-symbols-outlined text-[18px]">
                logout
              </span>
            </button>
          </div>
        </div>
      </aside>
      <div className="pl-72 flex flex-col min-h-screen">
        <header className="fixed top-0 left-72 right-0 h-16 bg-surface-container-lowest/90 backdrop-blur-xl shadow-[0_1px_8px_rgba(0,0,0,0.04)] z-40 flex items-center justify-between px-space-lg">
          <div className="flex items-center gap-space-md flex-1 max-w-2xl">
            <span className="px-space-sm py-1 rounded-full bg-surface-container text-on-surface font-label-sm text-label-sm font-medium whitespace-nowrap">
              Panel de Administración Promexa
            </span>
            <div className="relative flex-1">
              <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-outline text-[18px]">
                search
              </span>
              <input
                className="w-full h-10 pl-9 pr-space-md rounded-lg bg-surface-container-low text-on-surface placeholder:text-outline font-body-md text-body-md focus:bg-surface-container-lowest focus:outline-none transition-all"
                placeholder="Buscar usuarios, reportes, RUC, publicaciones..."
                type="text"
              />
            </div>
          </div>
          <div className="flex items-center gap-space-md">
            <div className="hidden md:flex items-center gap-1.5 px-space-sm py-1 rounded-full bg-surface-container-low text-on-surface-variant font-label-sm text-label-sm">
              <span className="material-symbols-outlined text-primary text-[16px]">
                lock
              </span>
              <span>Infraestructura Segura</span>
            </div>
            <Link
              href="/"
              className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-container-low hover:bg-surface-container text-primary font-label-sm text-label-sm transition-colors border border-outline-variant/30"
              title="Ver feed social y marketplace"
            >
              <span className="material-symbols-outlined text-[16px]">
                public
              </span>
              <span>Ir al Feed</span>
            </Link>
            <div className="relative">
              <button className="w-10 h-10 rounded-lg bg-surface-container-low hover:bg-surface-container-high text-on-surface-variant flex items-center justify-center transition-colors relative">
                <span className="material-symbols-outlined text-[20px]">
                  notifications
                </span>
                <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-error"></span>
              </button>
            </div>
            <div className="flex items-center gap-space-sm pl-space-sm">
              <div className="w-8 h-8 rounded-full bg-primary flex items-center justify-center">
                <span className="material-symbols-outlined text-on-primary text-[18px]">
                  person
                </span>
              </div>
              <div className="hidden sm:flex flex-col text-left">
                <span className="font-label-md text-label-md text-on-surface">
                  {adminDisplayName}
                </span>
                <span className="font-caption text-caption text-on-surface-variant">
                  Superadmin
                </span>
              </div>
              <span className="material-symbols-outlined text-on-surface-variant text-[18px]">
                expand_more
              </span>
            </div>
          </div>
        </header>
        <main className="flex-1 pt-16 w-full bg-surface px-space-lg py-space-lg">
          <div className="flex flex-col w-full gap-space-lg">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-space-md">
              <div>
                <h1 className="font-headline-xl text-headline-xl text-on-surface tracking-tight">Bandeja de moderación</h1>
                <p className="font-body-md text-body-md text-on-surface-variant mt-1 max-w-3xl">
                  Denuncias pendientes sobre publicaciones y productos. Primero aparece el contenido con más denuncias.
                  Descartar mantiene el contenido; eliminar lo borra y cierra todas sus denuncias.
                </p>
              </div>
              <button type="button" onClick={loadQueue}
                className="h-10 px-4 rounded-lg border border-outline-variant bg-surface-container-lowest hover:bg-surface-container text-sm font-semibold flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">refresh</span>Actualizar
              </button>
            </div>

            <div role="tablist" aria-label="Tipo de contenido" className="flex gap-2">
              {([["todos", "Todos", queue?.length ?? 0], ["post", "Publicaciones", count("post")], ["product", "Productos", count("product")]] as const).map(([id, label, n]) => (
                <button key={id} role="tab" aria-selected={activeTab === id} type="button" onClick={() => setActiveTab(id)}
                  className={`px-4 py-2 rounded-full text-sm font-semibold ${activeTab === id ? "bg-primary text-on-primary" : "bg-surface-container text-on-surface hover:bg-surface-container-high"}`}>
                  {label} ({n})
                </button>
              ))}
            </div>

            {loadError && (
              <div role="alert" className="rounded-xl bg-error-container text-on-error-container px-4 py-3 text-sm">{loadError}</div>
            )}
            {!queue && !loadError && <p className="text-on-surface-variant text-sm">Cargando denuncias…</p>}
            {queue && visible.length === 0 && (
              <div className="rounded-2xl bg-surface-container-lowest p-space-lg text-center text-on-surface-variant">
                <span className="material-symbols-outlined text-[40px] text-[#16A34A]" aria-hidden="true">verified</span>
                <p className="mt-2 font-semibold text-on-surface">No hay denuncias pendientes</p>
              </div>
            )}

            <ul className="flex flex-col gap-space-md">
              {visible.map((item) => {
                const key = `${item.targetType}:${item.targetId}`;
                const busy = busyKey === key;
                return (
                  <li key={key} className={`rounded-2xl bg-surface-container-lowest p-space-md shadow-[0_1px_8px_rgba(0,0,0,0.04)] border-l-4 ${item.reports.length >= 3 ? "border-error" : "border-outline-variant"}`}>
                    <div className="flex flex-col md:flex-row gap-space-md">
                      {item.content?.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={item.content.image} alt="" className="w-20 h-20 rounded-lg object-cover flex-shrink-0" />
                      ) : (
                        <div className="w-20 h-20 rounded-lg bg-surface-container flex items-center justify-center flex-shrink-0">
                          <span className="material-symbols-outlined text-on-surface-variant" aria-hidden="true">{item.targetType === "post" ? "article" : "storefront"}</span>
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                          <span className="px-2 py-0.5 rounded-full bg-surface-container text-on-surface">{item.targetType === "post" ? "Publicación" : "Producto"}</span>
                          <span className={`px-2 py-0.5 rounded-full ${item.reports.length >= 3 ? "bg-error text-on-error" : "bg-secondary-container text-on-secondary-container"}`}>
                            {item.reports.length} denuncia{item.reports.length === 1 ? "" : "s"}
                          </span>
                        </div>
                        {item.content ? (
                          <>
                            <p className="mt-2 text-on-surface font-medium break-words line-clamp-3">{item.content.title}</p>
                            <p className="text-sm text-on-surface-variant">Autor: {item.content.author.name}</p>
                          </>
                        ) : (
                          <p className="mt-2 text-on-surface-variant italic">El contenido ya no existe; puedes descartar las denuncias.</p>
                        )}
                        <ul className="mt-3 flex flex-col gap-1.5 text-sm">
                          {item.reports.map((r) => (
                            <li key={r.id} className="text-on-surface-variant">
                              <span className="font-semibold text-on-surface">{r.reason}</span>
                              {r.details ? ` — ${r.details}` : ""}
                              <span className="text-xs"> · {r.reporter.name}, {new Date(r.createdAt).toLocaleString("es-PE", { timeZone: "America/Lima" })}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="flex md:flex-col gap-2 md:w-40 flex-shrink-0">
                        <button type="button" disabled={busy} onClick={() => resolve(item, "dismiss")}
                          className="h-10 px-4 rounded-lg border border-outline-variant hover:bg-surface-container text-sm font-semibold disabled:opacity-60">
                          Descartar
                        </button>
                        {item.content && (
                          <button type="button" disabled={busy} onClick={() => resolve(item, "remove")}
                            className="h-10 px-4 rounded-lg bg-error text-on-error text-sm font-semibold disabled:opacity-60">
                            Eliminar {item.targetType === "post" ? "publicación" : "producto"}
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </main>
        <footer className="w-full bg-surface-container-lowest py-space-md px-space-lg">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-space-xs font-caption text-caption text-on-surface-variant">
            <span>
              Promexa Enterprise Backoffice © 2025. Todos los derechos
              reservados.
            </span>
            <div className="flex items-center gap-space-md">
              <span>Versión del sistema: v1.4.2</span>
              <span className="text-outline">•</span>
              <span className="text-error font-medium">
                Uso Interno Estrictamente Confidencial
              </span>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
