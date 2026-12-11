"use client";
// Force-rebuild marker: trivial touch to bust a stale Vercel build cache.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { jsPDF } from "jspdf";
import type { Product, ProductVariant, PriceTier, CartItem } from "@/types";
import { getProductUnitPrice, resolveCosto, formatMXN } from "@/lib/pricing";
import { useCart, productDraftCartItemId } from "@/lib/cart/CartContext";
import { waitForImages, waitForFonts } from "@/lib/waitForImages";
import { CotizacionItemCard } from "@/app/carrito/CotizacionDoc";
import { VIEW_ORDER, type ResolvedProductAssets } from "./personalizar/types";
import { normalizeProductKey, isGarmentProduct } from "./personalizar/printAreas";

interface Props {
  product: Product & { variants: ProductVariant[] };
  priceTiers: PriceTier[];
  // Ejes reales (Frente/Reverso/Izquierda/Derecha) por color + foto "con
  // modelo" opcional, también por color cuando el producto tiene
  // subcarpetas de color -- mismos archivos que ya usa el Personalizador
  // (ver page.tsx). Alimentan la galería de miniaturas debajo de la foto
  // principal (mismo mecanismo que ya usan productos como Tapete, solo que
  // ahí viene de product_variants.images en vez de estos archivos locales).
  resolvedGallery: ResolvedProductAssets;
  modelShots: Record<string, string | null>;
}

interface Review {
  id: string;
  name: string;
  rating: number;
  comment: string;
  date: Date;
}

// Productos cuya galería real ya subida (product_variants.images) debe
// ganar SIEMPRE, aunque este producto/color también tenga "ejes"
// resueltos -- ver el comentario junto a `preferRealGallery` más abajo.
// Nombre exacto del producto (mismo normalizeProductKey tolerante que
// PRODUCT_PRINT_AREAS/getApplicableViews en printAreas.ts), agregado a
// mano solo cuando el usuario confirma que la galería real es mejor.
// Tapete Century: mismo caso que el Tapete de Yoga Minsk -- sus "ejes"
// hoy son solo 1 foto de Frente por color (fondo del Personalizador),
// mientras que product_variants.images ya trae 2 fotos reales por color
// (Azul/Rosa/Negro). Sin este override, arreglar el reconocimiento de
// esos dos colores (ver detectColor en resolveProductAssets.ts) haría
// que la ficha sustituyera esas 2 fotos reales por la única de Frente --
// la misma regresión ya detectada y corregida una vez con el otro tapete.
// Set de ejercicio Bor: mismo patrón otra vez -- sus "ejes" (bolsa +
// liga frente/reverso) son fondo del Personalizador, mientras que
// product_variants.images ya trae 4 fotos reales curadas del set
// completo. Agregado de una vez (no después de detectar la regresión en
// producción, como pasó con los dos tapetes) al introducir sus ejes.
// Playera Over: mismo síntoma otra vez, pero esta vez SÍ es una prenda
// real -- "Negro"/"Blanco" calzan con los GarmentColor reconocidos, así
// que la galería caía en la librería compartida de fotos de stock por
// color en vez de las fotos propias recién subidas (ver charla
// 2026-10-09, "acabo de cambiar todas estas imágenes... no se
// actualizaron"). Este flag solo controla la GALERÍA de esta página --
// los fondos de las vistas del Personalizador (Frente/Reverso para
// colocar el logo) siguen resolviendo del sistema de ejes de siempre,
// sin tocarse.
// Playera Infantil: mismo síntoma una vez más -- en cuanto se subió
// Frente/Reverso/Izquierda/Derecha al Personalizador, la ficha dejó de
// mostrar las fotos reales recién acomodadas en product_variants.images
// y solo mostraba las plantillas planas del Personalizador (ver charla
// 2026-10-12, "pq solo me salen las fotos del personalizador?").
// Tote Bag Manta Cruda: mismo síntoma otra vez -- sus "ejes" son solo 2
// fondos del Personalizador (Vistas del Personalizador 2/10), mientras
// que product_variants.images ya trae 7 fotos reales curadas. El
// usuario reportó "agregué fotos... pero no aparecen" refiriéndose a la
// ficha pública -- sí se habían guardado (se veían bien en /admin), solo
// que esta regla las tapaba con las 2 de fondo (ver charla 2026-12-10).
const PRODUCTS_PREFERRING_REAL_GALLERY = new Set([
  "tapete de yoga minsk",
  "tapete century",
  "set de ejercicio bor",
  "playera over",
  "playera infantil",
  "tote bag manta cruda",
]);

// "Guía de Tallas" por defecto es la tabla de prenda (Ancho/Largo/Manga,
// XS-XXXL) -- no aplica a un producto que no es ropa. Un producto agregado
// aquí a mano (mismo criterio explícito de siempre, nunca inferido de la
// categoría) usa su propio editable en vez de esa tabla genérica. Tapete
// de Yoga Minsk: mismo lenguaje visual (tarjeta redondeada, callouts A/B),
// pero con las medidas reales del tapete extendido en vez de una talla.
const PRODUCT_SIZE_GUIDES: Record<string, string> = {
  "tapete de yoga minsk": "/Home/PAG 3/GUÍA DE TALLAS - TAPETE.svg",
  // Tapete Century: mismo tratamiento, más una segunda tabla para las
  // medidas reales de su funda (184×62×0.8 cm el tapete, 84×14 cm la
  // funda -- el Tapete de Yoga Minsk no la tenía porque esa medida no se
  // había dado todavía).
  "tapete century": "/Home/PAG 3/GUÍA DE TALLAS - TAPETE CENTURY.svg",
  // Set de ejercicio Bor: no es una sola superficie plana (banda +
  // cuerda + bolso), así que en vez del diagrama con callouts A/B es una
  // tabla simple, un renglón por artículo real -- 30×5 cm la banda
  // elástica, 3 m la cuerda (ambas medidas de la descripción real del
  // producto). El bolso de malla no trae medida propia dada -- se
  // menciona solo como nota, nunca se inventa un número para él.
  "set de ejercicio bor": "/Home/PAG 3/MEDIDAS - SET DE EJERCICIO BOR.svg",
  // Sudadera Ocean: sigue siendo una prenda con tallas reales (por eso el
  // label de abajo NO cambia a "Medidas") -- pero la tabla genérica de
  // playera (Ancho/Largo/Manga, XS-XXXL) no son las medidas reales de
  // ESTA sudadera. Reemplaza esa tabla por una propia (Ancho/Largo nada
  // más, sin Manga -- el usuario no dio esa medida para la sudadera) con
  // los valores reales que dio el usuario, XS-3XL.
  "sudadera ocean": "/Home/PAG 3/GUÍA DE TALLAS - SUDADERA OCEAN.svg",
};
const DEFAULT_SIZE_GUIDE = "/Home/PAG 3/GUÍA DE TALLAS.svg";

// Sin reseñas de muestra -- hasta que haya reseñas reales de clientes
// (charla 2026-10-09: las de "Juan Pérez"/"Ana López" eran de relleno,
// las mismas 2 en TODOS los productos, y se podían confundir con reales).
const REVIEWS_SEED: Review[] = [];

function getInitials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
}

function formatReviewDate(date: Date) {
  // timeZone: "UTC" es obligatorio aquí — sin esto, "2026-06-10" (parseado
  // como medianoche UTC) se formatea distinto en el servidor (UTC) que en
  // el navegador del usuario (ej. America/Mexico_City, UTC-6 -> "9 jun").
  // Ese texto distinto entre el HTML del servidor y el del cliente es un
  // error de hidratación real: React descarta y vuelve a montar TODO el
  // árbol de la ficha de golpe apenas detecta el mismatch, lo que a veces
  // se "come" el primer click del usuario justo después de cargar la
  // página (por eso "Selecciona Cantidad" podía no reaccionar al primer +).
  return date.toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function DocIcon({ className = "" }: { className?: string }) {
  return (
    <svg className={`w-4 h-4 shrink-0 ${className}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  );
}

function RulerIcon({ className = "" }: { className?: string }) {
  return (
    <svg className={`w-4 h-4 shrink-0 ${className}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 8h18M3 8v8a1 1 0 001 1h16a1 1 0 001-1V8M7 8v3m4-3v3m4-3v3m4-3v3" />
    </svg>
  );
}

function TagIcon({ className = "" }: { className?: string }) {
  return (
    <svg className={`w-4 h-4 shrink-0 ${className}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9.568 3H5.25A2.25 2.25 0 003 5.25v4.318c0 .597.237 1.169.659 1.591l9.581 9.581a2.25 2.25 0 003.182 0l4.318-4.318a2.25 2.25 0 000-3.182L10.409 3.66A2.25 2.25 0 008.818 3z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 6h.008v.008H6V6z" />
    </svg>
  );
}

function ThreadIcon({ className = "" }: { className?: string }) {
  return (
    <svg className={`w-4 h-4 shrink-0 ${className}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2m0 14v2M5.6 5.6l1.4 1.4m10 10l1.4 1.4M3 12h2m14 0h2M5.6 18.4l1.4-1.4m10-10l1.4-1.4" />
      <circle cx="12" cy="12" r="3.5" />
    </svg>
  );
}

function DotsIcon() {
  return (
    <svg className="w-4 h-4" viewBox="0 0 16 16">
      <circle cx="4" cy="4" r="2.6" fill="#F472B6" />
      <circle cx="12" cy="4" r="2.6" fill="#38BDF8" />
      <circle cx="4" cy="12" r="2.6" fill="#FBBF24" />
      <circle cx="12" cy="12" r="2.6" fill="#1E2532" />
    </svg>
  );
}

// Switch "Multicolor" premium. OFF conserva el diseño original (blanco,
// texto negro, track gris, sin degradados/glow). ON revela un degradado
// rosa→violeta→cian con un wipe de izquierda a derecha (550ms, spring en
// el thumb), halo ambiental rosa/cian, y una respiración/shine muy sutil
// mientras permanece activo. `pulse` dispara, una sola vez por activación,
// la animación de los puntos + el efecto "wow" en los swatches de color.
function MulticolorSwitch({
  checked,
  pulse,
  onToggle,
}: {
  checked: boolean;
  pulse: number;
  onToggle: () => void;
}) {
  const justActivated = checked && pulse > 0;

  return (
    <label
      className="relative flex items-center gap-2.5 rounded-full overflow-hidden pl-3.5 pr-1.5 py-1.5 cursor-pointer select-none bg-white transition-shadow duration-500 ease-out"
      style={{
        boxShadow: checked
          ? "0 2px 10px rgba(0,0,0,0.08), -10px 0 26px rgba(255,77,184,0.28), 10px 0 26px rgba(0,212,255,0.28)"
          : "0 2px 10px rgba(0,0,0,0.08), -10px 0 26px rgba(255,77,184,0), 10px 0 26px rgba(0,212,255,0)",
      }}
    >
      {/* Fill de degradado — se revela de izquierda a derecha al activar */}
      <span
        aria-hidden
        className={`absolute inset-0 rounded-full transition-[clip-path] duration-[550ms] ease-out ${
          checked ? "animate-multicolor-drift" : ""
        }`}
        style={{
          backgroundImage: "linear-gradient(90deg, #FF4DB8 0%, #7B61FF 50%, #00D4FF 100%)",
          backgroundSize: "160% 100%",
          clipPath: checked ? "inset(0 0% 0 0 round 999px)" : "inset(0 100% 0 0 round 999px)",
        }}
      />
      {/* Halo que "respira" muy sutilmente mientras el switch está activo */}
      {checked && (
        <span
          aria-hidden
          className="absolute inset-0 rounded-full pointer-events-none animate-multicolor-breathe"
          style={{ boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.15)" }}
        />
      )}
      {/* Brillo tipo vidrio que recorre el botón cada ~7s */}
      {checked && (
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 w-8 bg-white/60 blur-md animate-multicolor-shine"
        />
      )}

      <span key={`dots-${pulse}`} className={`relative z-10 ${justActivated ? "animate-dots-activate" : ""}`}>
        <DotsIcon />
        {justActivated && (
          <span aria-hidden className="absolute -inset-1.5 rounded-full bg-white/70 animate-sparkle-out" />
        )}
      </span>

      <span
        className={`relative z-10 text-sm font-bold transition-colors duration-300 ${
          checked ? "text-white" : "text-foreground"
        }`}
      >
        Multicolor
      </span>

      <button
        type="button"
        onClick={onToggle}
        className={`relative z-10 w-9 h-5 rounded-full transition-colors duration-500 ${
          checked ? "bg-white/25" : "bg-gradient-to-b from-gray-200 to-gray-300"
        }`}
      >
        <span
          className="absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white"
          style={{
            transform: checked ? "translateX(16px)" : "translateX(0)",
            transition: "transform 550ms cubic-bezier(0.34,1.56,0.64,1)",
            boxShadow:
              "inset 0 -1px 1px rgba(0,0,0,0.06), inset 0 1px 1px rgba(255,255,255,0.9), 0 1px 3px rgba(0,0,0,0.25)",
          }}
        >
          <span className="absolute top-[2px] left-1/2 -translate-x-1/2 w-2 h-[3px] rounded-full bg-white/90 blur-[1px]" />
        </span>
      </button>
    </label>
  );
}

function StarIcon({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="currentColor">
      <path d="M10 1.5l2.6 5.27 5.82.85-4.21 4.1 1 5.78L10 14.9l-5.21 2.6 1-5.78-4.21-4.1 5.82-.85L10 1.5z" />
    </svg>
  );
}

// Selector de estrellas interactivo: ilumina progresivamente en hover
// (200ms, amarillo premium) y confirma la calificación al hacer clic.
function StarRatingInput({
  value,
  onSelect,
  size = "md",
}: {
  value: number;
  onSelect: (n: number) => void;
  size?: "md" | "lg";
}) {
  const [hover, setHover] = useState(0);
  const starClass = size === "lg" ? "w-9 h-9" : "w-6 h-6";
  const display = hover || value;

  return (
    <div className="flex gap-1" onMouseLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((i) => (
        <button
          key={i}
          type="button"
          onMouseEnter={() => setHover(i)}
          onClick={() => onSelect(i)}
          aria-label={`${i} estrella${i === 1 ? "" : "s"}`}
          className="focus:outline-none"
        >
          <StarIcon
            className={`${starClass} transition-colors duration-200 ${
              display >= i ? "text-[#FDBA12]" : "text-gray-200"
            }`}
          />
        </button>
      ))}
    </div>
  );
}

function InfoLink({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex items-center gap-1.5 font-semibold text-foreground transition-colors duration-200 text-left cursor-pointer hover:text-primary"
    >
      <span className="inline-flex">{icon}</span>
      <span>{label}</span>
    </button>
  );
}

// Modal centrado (overlay negro 45% + fade/scale ~220ms) para mostrar los
// editables existentes de "Guía de Tallas" y "Rango de precios" tal cual,
// sin rediseñarlos. Cierra con click afuera, Esc o el botón X.
function InfoModal({
  open,
  onClose,
  imgSrc,
  alt,
}: {
  open: boolean;
  onClose: () => void;
  imgSrc: string;
  alt: string;
}) {
  const [entered, setEntered] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setEntered(false);
      return;
    }
    const raf = requestAnimationFrame(() => setEntered(true));
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "Tab") {
        const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        if (!focusable || focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      cancelAnimationFrame(raf);
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className={`fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/45 transition-opacity duration-[220ms] ease-out ${
        entered ? "opacity-100" : "opacity-0"
      }`}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={alt}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative max-w-[90vw] max-h-[85vh] outline-none transition-all duration-[220ms] ease-out ${
          entered ? "opacity-100 scale-100" : "opacity-0 scale-95"
        }`}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar"
          className="absolute -top-3 -right-3 w-8 h-8 rounded-full bg-white shadow-md flex items-center justify-center text-foreground hover:text-primary transition-colors"
        >
          ✕
        </button>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={imgSrc} alt={alt} className="max-w-[90vw] max-h-[85vh] w-auto h-auto block" />
      </div>
    </div>
  );
}

// Visor de la foto principal a pantalla completa, con flechas para navegar
// todas las fotos del color seleccionado (ver charla 2026-12-10: "que se
// haga más grande dicha foto... y que aparezcan flechitas"). Mismo
// lenguaje visual que InfoModal (overlay, fade+scale, foco atrapado, Esc
// cierra) -- las flechas además mueven `selectedImage`, así que al cerrar
// el visor la miniatura seleccionada abajo queda igual de sincronizada que
// si se hubiera navegado con las miniaturas directamente.
function GalleryLightbox({
  images,
  index,
  onIndexChange,
  onClose,
}: {
  images: string[];
  index: number;
  onIndexChange: (i: number) => void;
  onClose: () => void;
}) {
  const [entered, setEntered] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true));
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") { onClose(); return; }
      if (e.key === "ArrowRight") onIndexChange((index + 1) % images.length);
      if (e.key === "ArrowLeft") onIndexChange((index - 1 + images.length) % images.length);
    }
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      cancelAnimationFrame(raf);
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, onIndexChange, index, images.length]);

  return (
    <div
      className={`fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 transition-opacity duration-[220ms] ease-out ${
        entered ? "opacity-100" : "opacity-0"
      }`}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Foto del producto"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative max-w-[90vw] max-h-[85vh] outline-none transition-all duration-[220ms] ease-out ${
          entered ? "opacity-100 scale-100" : "opacity-0 scale-95"
        }`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={images[index]} alt="" className="max-w-[90vw] max-h-[85vh] w-auto h-auto block rounded-lg" />
      </div>

      <button
        type="button"
        onClick={onClose}
        aria-label="Cerrar"
        className="absolute right-6 top-6 text-3xl text-white/80 hover:text-white transition-colors"
      >
        ✕
      </button>

      {images.length > 1 && (
        <>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onIndexChange((index - 1 + images.length) % images.length); }}
            aria-label="Foto anterior"
            className="absolute left-4 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-2xl text-white hover:bg-white/20 transition-colors"
          >
            ‹
          </button>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onIndexChange((index + 1) % images.length); }}
            aria-label="Foto siguiente"
            className="absolute right-4 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-2xl text-white hover:bg-white/20 transition-colors"
          >
            ›
          </button>
          <span className="absolute bottom-6 left-1/2 -translate-x-1/2 text-sm text-white/70">
            {index + 1} / {images.length}
          </span>
        </>
      )}
    </div>
  );
}

// "Ficha técnica" -- el usuario pidió que mostrara el producto EXACTO
// como se ve en una cotización real (mismo formato acordado, ver charla
// 2026-09-16) y que se pudiera descargar en PDF igual que ahí (ver charla
// 2026-12-10). Reutiliza CotizacionItemCard (el mismo renglón que ya usa
// CotizacionDoc.tsx para el carrito) con un CartItem armado por el
// llamador vía buildDraftCartItem() -- es la MISMA función que ya usa el
// autoguardado/"Agregar al carrito" de esta página, así que la ficha
// siempre refleja el color/talla/cantidad/técnica real que el cliente ya
// tiene elegidos, nunca una copia aparte que se pueda desincronizar.
// Mismo método de descarga que "Descargar cotización" en carrito/page.tsx
// (html2canvas + jsPDF, página a la medida del contenido) para que el PDF
// resultante se vea y se comporte igual en ambos lados.
function FichaTecnicaModal({
  open,
  onClose,
  item,
}: {
  open: boolean;
  onClose: () => void;
  item: CartItem;
}) {
  const [entered, setEntered] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const docRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setEntered(false);
      return;
    }
    const raf = requestAnimationFrame(() => setEntered(true));
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      cancelAnimationFrame(raf);
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  async function handleDownload() {
    if (!docRef.current || downloading) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      const node = docRef.current;
      const { default: html2canvas } = await import("html2canvas");
      await Promise.all([waitForImages(node), waitForFonts()]);
      const canvas = await html2canvas(node, { scale: 2, useCORS: true, backgroundColor: "#ffffff" });
      const dataUrl = canvas.toDataURL("image/png");
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error("No se pudo generar la ficha técnica."));
        i.src = dataUrl;
      });
      const margin = 24;
      const pageWidth = 792;
      const contentWidth = pageWidth - margin * 2;
      const contentHeight = contentWidth * (img.height / img.width);
      const pageHeight = contentHeight + margin * 2;
      const pdf = new jsPDF({ unit: "pt", format: [pageWidth, pageHeight] });
      pdf.addImage(dataUrl, "PNG", margin, margin, contentWidth, contentHeight);
      pdf.save(`ficha-tecnica-${item.product.sku}.pdf`);
    } catch (err) {
      console.error("Error al generar la ficha técnica:", err);
      setDownloadError(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div
      className={`fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/45 transition-opacity duration-[220ms] ease-out ${
        entered ? "opacity-100" : "opacity-0"
      }`}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Ficha técnica"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-[30px] bg-[#F8F7F9] outline-none transition-all duration-[220ms] ease-out ${
          entered ? "opacity-100 scale-100" : "opacity-0 scale-95"
        }`}
      >
        <div className="flex items-center justify-between gap-4 border-b border-ui-border bg-white px-6 py-4">
          <h2 className="font-display text-lg font-bold text-foreground">Ficha técnica</h2>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleDownload}
              disabled={downloading}
              className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-dark transition-colors hover:bg-primary-light disabled:opacity-60"
            >
              {downloading ? "Generando..." : "Descargar PDF"}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar"
              className="flex h-8 w-8 items-center justify-center rounded-full text-foreground transition-colors hover:text-primary"
            >
              ✕
            </button>
          </div>
        </div>

        {downloadError && (
          <p className="px-6 pt-3 text-xs text-red-500">Error: {downloadError}</p>
        )}

        <div className="overflow-auto p-6">
          <div ref={docRef} className="mx-auto" style={{ width: 920, backgroundColor: "#ffffff", padding: 32 }}>
            <CotizacionItemCard item={item} />
          </div>
        </div>
      </div>
    </div>
  );
}

// "Precios por volumen" — antes era un modal que había que abrir con clic
// (PriceRangeModal). El usuario pidió que se viera directo en la ficha, sin
// clic, y ligado a la cantidad real que ya tiene seleccionada (ver charla
// 2026-12-10, mockup aprobado: "que se vea en el mismo detalle de
// producto"). Mismo cálculo real que usaba el modal (getProductUnitPrice
// con el costo/price_tiers reales del producto) -- nunca se inventan
// precios genéricos. El rango que aplica a `quantity` se resalta igual que
// el color/talla activos (mismo lenguaje visual ya usado en el resto de la
// ficha), y tocar un rango salta la cantidad a su mínimo (vía
// onSelectTier, que ya es setMainQuantity en el llamador -- misma única
// fuente de verdad de cantidad de siempre).
function VolumePricingLadder({
  tiers,
  costo,
  costoTiers,
  overrides,
  quantity,
  onSelectTier,
}: {
  tiers: PriceTier[];
  costo: number;
  costoTiers?: Product["costo_tiers"];
  overrides?: Record<string, number> | null;
  quantity: number;
  onSelectTier: (qtyMin: number) => void;
}) {
  // Con 0-1 rango no hay nada que comparar -- no tiene sentido mostrar la
  // tarjeta completa por una sola tarifa fija.
  if (tiers.length < 2) return null;

  const tierPrice = (tier: PriceTier) =>
    getProductUnitPrice(resolveCosto(costo, tier.qty_min, costoTiers), tier.qty_min, tiers, overrides);
  const basePrice = tierPrice(tiers[0]);
  const activeTier =
    tiers.find((t) => quantity >= t.qty_min && (t.qty_max == null || quantity <= t.qty_max)) ?? tiers[tiers.length - 1];

  return (
    <div className="rounded-2xl border border-ui-border bg-white p-4">
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
          <TagIcon className="text-accent-coral" />
          Precios por volumen
        </p>
        <p className="text-[11px] text-ui-gray">IVA incluido c/u</p>
      </div>

      <div className="flex gap-1 overflow-x-auto no-scrollbar pb-1 mt-3">
        {tiers.map((tier) => {
          const price = tierPrice(tier);
          const isActive = tier.id === activeTier.id;
          const savings = Math.round((1 - price / basePrice) * 100);
          return (
            <button
              key={tier.id}
              type="button"
              onClick={() => onSelectTier(tier.qty_min)}
              className={`relative shrink-0 w-[55px] rounded-xl pt-2 pb-2 px-0.5 flex flex-col items-center transition-all duration-150 ease-out ${
                isActive
                  ? "bg-primary/10 border-2 border-primary shadow-[0_0_0_3px_rgba(87,224,217,0.12)]"
                  : "bg-white border border-ui-border shadow-[0_6px_18px_rgba(15,23,42,0.05),0_2px_6px_rgba(15,23,42,0.03)] hover:-translate-y-[2px]"
              }`}
            >
              {isActive && (
                <span className="absolute left-0.5 top-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-primary text-[8px] font-bold text-white">
                  ✓
                </span>
              )}
              <span className="whitespace-nowrap text-[9px] font-medium text-ui-gray">{tier.label}</span>
              <span className={`font-display text-[13px] font-extrabold ${isActive ? "text-primary-dark" : "text-foreground"}`}>
                {formatMXN(price)}
              </span>
              {savings > 0 && (
                <span className="absolute bottom-0.5 right-0.5 rounded-full bg-accent-coral px-1 py-0.5 text-[7px] font-bold text-white">
                  -{savings}%
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const REVIEW_MAX_LENGTH = 500;

// Modal para calificar y escribir una reseña — mismo lenguaje visual que
// InfoModal (overlay negro 45%, fade+scale ~220ms, foco atrapado, Esc/click
// afuera cierran), pero con un formulario interactivo en vez de una imagen.
function ReviewModal({
  open,
  onClose,
  initialRating,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  initialRating: number;
  onSubmit: (data: { rating: number; comment: string }) => void;
}) {
  const [entered, setEntered] = useState(false);
  const [rating, setRating] = useState(initialRating);
  const [comment, setComment] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setEntered(false);
      return;
    }
    setRating(initialRating);
    setComment("");
    const raf = requestAnimationFrame(() => setEntered(true));
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "Tab") {
        const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        if (!focusable || focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      cancelAnimationFrame(raf);
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialRating]);

  if (!open) return null;

  const canPublish = rating > 0 && comment.trim().length > 0;

  function handlePublish() {
    if (!canPublish) return;
    onSubmit({ rating, comment: comment.trim() });
    onClose();
  }

  return (
    <div
      className={`fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/45 transition-opacity duration-[220ms] ease-out ${
        entered ? "opacity-100" : "opacity-0"
      }`}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Escribir una reseña"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-md bg-white rounded-[24px] p-6 sm:p-8 outline-none transition-all duration-[220ms] ease-out ${
          entered ? "opacity-100 scale-100" : "opacity-0 scale-95"
        }`}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar"
          className="absolute -top-3 -right-3 w-8 h-8 rounded-full bg-white shadow-md flex items-center justify-center text-foreground hover:text-primary transition-colors"
        >
          ✕
        </button>

        <h2 className="font-display font-bold text-lg text-foreground mb-4">¿Qué te pareció este producto?</h2>

        <StarRatingInput value={rating} onSelect={setRating} size="lg" />

        <textarea
          value={comment}
          onChange={(e) => setComment(e.target.value.slice(0, REVIEW_MAX_LENGTH))}
          maxLength={REVIEW_MAX_LENGTH}
          rows={4}
          placeholder="Cuéntanos tu experiencia con el producto..."
          className="mt-4 w-full resize-none rounded-2xl border border-ui-border bg-gray-50 p-3 text-sm text-foreground placeholder:text-ui-gray/70 focus:outline-none focus:border-primary transition-colors duration-200"
        />
        <p className="text-xs text-ui-gray text-right mt-1">
          {comment.length}/{REVIEW_MAX_LENGTH}
        </p>

        <div className="flex gap-3 mt-5">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-3 rounded-full border border-ui-border text-foreground font-semibold text-sm hover:bg-gray-50 transition-colors duration-200"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handlePublish}
            disabled={!canPublish}
            className="flex-1 py-3 rounded-full bg-[#282B34] text-white font-semibold text-sm shadow-[0_4px_16px_rgba(40,43,52,0.15)] hover:shadow-[0_8px_24px_rgba(40,43,52,0.22)] hover:opacity-90 transition-all duration-300 ease-in-out disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:shadow-[0_4px_16px_rgba(40,43,52,0.15)]"
          >
            Publicar reseña
          </button>
        </div>
      </div>
    </div>
  );
}

// Envoltura de animación de entrada/salida para cada sección de tallas por
// color. Entrada: opacity 0→1 + translateY 12px→0 (300ms ease-out).
// Salida: opacity 1→0 + translateY 0→-12px (200ms ease-out); al terminar
// la transición, avisa al padre (onExited) para quitarla del DOM.
function AnimatedSizeSection({
  leaving,
  onExited,
  children,
}: {
  leaving: boolean;
  onExited: () => void;
  children: React.ReactNode;
}) {
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div
      onTransitionEnd={(e) => {
        if (e.propertyName === "opacity" && leaving) onExited();
      }}
      className={`transition-all ${
        leaving
          ? "opacity-0 -translate-y-3 duration-200 ease-out"
          : entered
          ? "opacity-100 translate-y-0 duration-300 ease-out"
          : "opacity-0 translate-y-3"
      }`}
    >
      {children}
    </div>
  );
}

// Contador − / número / + de una talla. El número es clicable y se
// convierte en un input editable (Enter o blur confirman el valor).
function SizeCounter({ qty, onChange }: { qty: number; onChange: (next: number) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(qty));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) setDraft(String(qty));
  }, [qty, editing]);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  function commit() {
    const parsed = parseInt(draft, 10);
    onChange(Number.isNaN(parsed) ? qty : Math.max(0, parsed));
    setEditing(false);
  }

  const buttonClass =
    "text-[10px] leading-none text-primary hover:scale-105 active:scale-90 transition-transform duration-150";

  return (
    <>
      <span className="block w-3/5 border-t border-gray-200 mt-0.5 pt-1" />
      <span className="flex items-center justify-center gap-2">
        <button type="button" onClick={() => onChange(Math.max(0, qty - 1))} aria-label="Restar" className={buttonClass}>
          −
        </button>
        {editing ? (
          <input
            ref={inputRef}
            type="text"
            inputMode="numeric"
            value={draft}
            onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ""))}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            className="font-display font-semibold text-[12px] w-4 text-center bg-transparent outline-none text-foreground"
          />
        ) : (
          <span
            key={qty}
            onClick={() => {
              setDraft(String(qty));
              setEditing(true);
            }}
            className="font-display font-semibold text-[12px] w-4 text-center text-foreground animate-badge-in cursor-text"
            style={{ animationDuration: "180ms" }}
          >
            {qty}
          </span>
        )}
        <button type="button" onClick={() => onChange(qty + 1)} aria-label="Sumar" className={buttonClass}>
          +
        </button>
      </span>
    </>
  );
}

// Tarjeta cuadrada premium con el total de piezas seleccionadas para un color.
// `onChange` opcional: cuando el producto tiene una sola talla ("Único"),
// esta tarjeta ES el único control de cantidad para ese color (ver el
// render más abajo -- ya no dibuja el chip "Único" con su propio +/-,
// redundante al ser la única talla). Mismo patrón de click-para-editar
// que SizeCounter (número real, no solo +/-, para escribir un número
// grande de un tirón). Sin `onChange` (multi-talla real) sigue siendo
// solo el total de lectura de siempre, sin nada que editar aquí.
function TotalPzasCard({ total, onChange }: { total: number; onChange?: (next: number) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(total));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) setDraft(String(total));
  }, [total, editing]);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  function commit() {
    if (!onChange) return;
    const parsed = parseInt(draft, 10);
    onChange(Number.isNaN(parsed) ? total : Math.max(0, parsed));
    setEditing(false);
  }

  return (
    <div
      className="ml-[22px] w-16 h-16 shrink-0 flex flex-col items-center justify-center bg-white border-2 border-primary rounded-[16px] shadow-[0_2px_12px_rgba(0,0,0,0.05)] transition-all duration-[180ms] hover:shadow-[0_6px_20px_rgba(0,0,0,0.1)] hover:-translate-y-0.5"
    >
      {editing ? (
        <input
          ref={inputRef}
          type="text"
          inputMode="numeric"
          value={draft}
          onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ""))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") setEditing(false);
          }}
          className="w-11 text-center font-display font-bold text-[20px] leading-none text-primary bg-transparent outline-none"
        />
      ) : (
        <span
          key={total}
          onClick={onChange ? () => setEditing(true) : undefined}
          className={`font-display font-bold text-[26px] leading-none text-primary animate-total-pulse ${onChange ? "cursor-text" : ""}`}
        >
          {total}
        </span>
      )}
      <span className="font-display font-medium text-[10px] uppercase tracking-wide text-foreground mt-1">
        Piezas
      </span>
    </div>
  );
}

export default function ProductDetail({ product, priceTiers, resolvedGallery, modelShots }: Props) {
  const router = useRouter();
  const { items: cartItems, upsertItem, removeItem, hydrated } = useCart();
  // Presente cuando se vuelve aquí con "Atrás" desde el Personalizador
  // mientras se editaba un renglón YA CONFIRMADO del carrito (ver
  // PersonalizerClient's "Atrás" y editarHref en carrito/page.tsx) -- el
  // efecto de restauración de abajo lo usa para saber CUÁL renglón leer
  // en vez de asumir siempre el borrador "en progreso".
  const editarCartItemId = useSearchParams().get("editar");

  // Espaciado de la columna derecha -- escala 0.75 confirmada en vivo con
  // el ajustador (ver charla 2026-09-16), ya horneada como fija. Los 2
  // tamaños base siguen igual de antes: "cortos" (etiqueta -> su propio
  // contenido) y "largos" (entre pasos distintos).
  const GAP_LONG = 15; // 20 * 0.75
  const GAP_SHORT = 6; // 8 * 0.75
  const GAP_QTY_TO_TALLAS = 10.875; // 14.5 * 0.75
  const GAP_TALLAS_LABEL = 4.5; // 6 * 0.75
  const GAP_CTA_TOP = 21; // 28 * 0.75
  const GAP_CTA_BOTTOM = 6; // 8 * 0.75

  // Espaciado de la columna izquierda -- escala 0.60 confirmada en vivo
  // con el ajustador (ver charla 2026-09-16), ya horneada como fija.
  const GAP_IMG_TO_THUMBS = 9.6; // 16 * 0.6
  const GAP_THUMB_GAP = 7.2; // 12 * 0.6
  // Microinteracción minimalista al hacer clic en "Personalizar
  // producto" -- pedido explícito: reemplaza POR COMPLETO la versión
  // anterior ("MAGIC SWEEP", con franjas de luz de dos colores +
  // destellos + flash coral) por algo inspirado en Apple/Stripe/Linear
  // -- nada de partículas/destellos/flash de color, solo una
  // microcompresión (scale 0.98) y una línea de luz blanca EXTREMADAMENTE
  // fina que recorre el borde del botón de izquierda a derecha una sola
  // vez, antes de navegar. El diseño PERMANENTE del botón (turquesa,
  // sin degradados) no cambia en nada -- ver handlePersonalizeClick.
  const [personalizeAnimating, setPersonalizeAnimating] = useState(false);
  // Género: un filtro sobre las variantes existentes, no un eje nuevo de
  // estado -- así todo lo que ya opera sobre `activeVariants` (multicolor,
  // tallas por color, el carrito "en curso") sigue funcionando igual, sin
  // tocarlo, para un producto con un solo género (gender=null en todas sus
  // variantes, el 100% de los productos antes de esto). Solo aparece el
  // selector cuando el producto realmente separa 2+ géneros (ver charla
  // 2026-10-09, Playera/Polo Infinity).
  const availableGenders = Array.from(
    new Set(product.variants.filter((v) => v.active && v.gender).map((v) => v.gender as string))
  ).sort((a, b) => (a === "hombre" ? -1 : b === "hombre" ? 1 : 0));
  const hasGenders = availableGenders.length > 1;
  const [selectedGender, setSelectedGender] = useState<string | null>(availableGenders[0] ?? null);
  const activeVariants = product.variants.filter(
    (v) => v.active && (!hasGenders || v.gender === selectedGender)
  );
  const [selectedVariant, setSelectedVariant] = useState<ProductVariant>(activeVariants[0] ?? product.variants[0]);
  const [selectedImage, setSelectedImage] = useState(0);
  const [multicolor, setMulticolor] = useState(false);
  // Se incrementa cada vez que Multicolor se activa; dispara, una sola
  // vez por activación, la animación de los puntos y el "wow" en swatches.
  const [colorPulse, setColorPulse] = useState(0);
  const [sizeGuideOpen, setSizeGuideOpen] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [fichaTecnicaOpen, setFichaTecnicaOpen] = useState(false);
  // Colores elegidos en modo Multicolor, en el orden en que se fueron seleccionando.
  const [selectedColorIds, setSelectedColorIds] = useState<string[]>([]);
  // ¿El mismo diseño para todos los colores del multicolor, o uno
  // distinto por color? (ver charla 2026-09-19). Solo importa con 2+
  // colores elegidos -- default "mismo diseño" (comportamiento de
  // siempre, un solo montaje de impresión sobre la cantidad combinada).
  const [mismoDiseno, setMismoDiseno] = useState(true);
  // Cantidad por talla, independiente por color: { [variantId]: { [talla]: cantidad } }.
  const [sizeQuantities, setSizeQuantities] = useState<Record<string, Record<string, number>>>({});
  // Cambiar de género es, en los hechos, cambiar de producto (otro set de
  // colores y tallas) -- limpia todo lo elegido para el género anterior en
  // vez de arrastrar colores/tallas que ya no existen en este. No corre en
  // el montaje inicial (ya arranca correcto, ver activeVariants arriba).
  const genderMountedRef = useRef(false);
  useEffect(() => {
    if (!genderMountedRef.current) {
      genderMountedRef.current = true;
      return;
    }
    setSelectedVariant(activeVariants[0] ?? product.variants[0]);
    setMulticolor(false);
    setSelectedColorIds([]);
    setSizeQuantities({});
    setSelectedImage(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedGender]);
  const [reviews, setReviews] = useState<Review[]>(REVIEWS_SEED);
  // Calificaciones "solo estrellas" — cuentan para el promedio y la
  // distribución, pero no generan una tarjeta de reseña visible.
  const [standaloneRatings, setStandaloneRatings] = useState<number[]>([]);
  const [quickRating, setQuickRating] = useState(0);
  const [reviewSort, setReviewSort] = useState<"recent" | "best" | "worst">("recent");
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [modalInitialRating, setModalInitialRating] = useState(0);
  // Edición manual del selector superior de cantidad (clic en el número ->
  // input editable), mismo patrón de interacción que SizeCounter.
  const [editingMainQty, setEditingMainQty] = useState(false);
  const [mainQtyDraft, setMainQtyDraft] = useState("1");
  const mainQtyInputRef = useRef<HTMLInputElement>(null);

  // Galería: si este producto/color tiene ejes reales resueltos (mismos
  // archivos que ya usa el Personalizador) se arma con "con modelo" primero
  // (cuando existe) y luego Frente/Reverso/Izquierda/Derecha/Funda -- igual
  // mecanismo de miniaturas que ya usan productos como Sudadera Ocean, solo
  // que acá las imágenes vienen de esos archivos locales en vez de
  // product_variants.images. Si el producto/color no tiene ejes resueltos
  // todavía, cae exactamente al comportamiento de siempre (las fotos ya
  // subidas a Supabase para esa variante) -- nunca se inventa nada.
  //
  // Excepción explícita (PRODUCTS_PREFERRING_REAL_GALLERY abajo): un
  // producto puede tener "ejes" resueltos y AÚN ASÍ preferir su galería
  // real. Caso real que expuso esto -- Tapete de Yoga Minsk: sus "ejes"
  // son solo 1 foto suelta pensada como fondo del canvas del
  // Personalizador (nunca como fotografía de producto), mientras que
  // product_variants.images ya trae 3 fotos reales curadas (rollo, plano,
  // funda) -- dejar que 1 foto de fondo sustituyera esas 3 fue justo el
  // reporte del usuario ("quiero que se vean los productos como antes
  // estaba"). Nunca se decide automáticamente comparando cantidades --
  // mismo criterio explícito por nombre exacto que getApplicableViews en
  // printAreas.ts: se agrega aquí a mano cuando el usuario confirma que la
  // galería real es la que debe ganar.
  const preferRealGallery = PRODUCTS_PREFERRING_REAL_GALLERY.has(normalizeProductKey(product.name));
  // El editable a mostrar y la ETIQUETA del link son dos preguntas
  // distintas -- se deshacen de un solo `customSizeGuide` compartido a
  // propósito, después de que Sudadera Ocean expuso el hueco: un
  // producto puede tener su propio editable en PRODUCT_SIZE_GUIDES SIN
  // dejar de ser una prenda (Sudadera Ocean sigue teniendo tallas reales
  // XS-3XL, solo que con sus medidas reales de sudadera en vez de la
  // tabla genérica de playera) -- "Medidas" en vez de "Guía de Tallas"
  // debe seguir dependiendo únicamente de isGarmentProduct (misma fuente
  // de verdad que ya decide los ejes/íconos del Personalizador), nunca de
  // si existe un editable custom.
  const sizeGuideSrc = PRODUCT_SIZE_GUIDES[normalizeProductKey(product.name)] ?? DEFAULT_SIZE_GUIDE;
  const sizeGuideLabel = isGarmentProduct(product.name) ? "Guía de Tallas" : "Medidas";
  // Llave real: el id de la variante, no su GarmentColor -- un color de
  // catálogo con nombre libre ("Azul Winkle", "Gris Fito"...) no calza con
  // ninguno de los 8 reconocidos, y resolveProductAssets.ts ya alía todo lo
  // resuelto (escaneo de carpetas + vistas de la base de datos) a esta
  // misma llave para cualquier variante, sin excepción (ver charla
  // 2026-09-23: "el Frente... pero las otras no me las muestra").
  const selectedColorKey = selectedVariant?.id ?? null;
  const ejesForColor =
    selectedColorKey && !preferRealGallery
      ? VIEW_ORDER.map((v) => resolvedGallery[v][selectedColorKey]).filter((url): url is string => !!url)
      : [];
  const modelShotUrl = selectedColorKey ? modelShots[selectedColorKey] : null;
  const images =
    ejesForColor.length > 0
      ? [modelShotUrl, ...ejesForColor].filter((url): url is string => !!url)
      : selectedVariant?.images ?? [];
  // Tallas propias de la variante (ej. Playera Infinity Mujer sin XXL)
  // ganan sobre las del producto cuando existen (ver Género arriba).
  const sizes = selectedVariant?.sizes_available ?? product.sizes_available;
  // El link "Guía de Tallas"/"Medidas" solo tiene sentido si hay algo real
  // que mostrar -- antes se basaba en isGarmentProduct, que por DEFAULT
  // (sin PRODUCT_APPLICABLE_VIEWS propio) marca a CUALQUIER producto como
  // prenda de los 4 costados clásicos, así que un producto sin tallas y
  // sin guía propia (ej. Tote Bag Manta Cruda) terminaba mostrando la
  // tabla genérica de playera (Ancho/Largo/Manga) sin venir al caso (ver
  // charla 2026-12-10: "la guía de tallas para este producto no está
  // habilitada"). Ahora solo se muestra con tallas reales (sizes_available)
  // o con una guía propia agregada a mano en PRODUCT_SIZE_GUIDES (tapetes,
  // sets...) -- nunca por default.
  const hasSizeGuide = sizes.length > 0 || normalizeProductKey(product.name) in PRODUCT_SIZE_GUIDES;
  // Un producto SIN tallas reales (sizes_available vacío -- "Deja vacío
  // si el producto no tiene tallas", ver el form de alta en /admin) de
  // todos modos necesita UN bucket donde guardar/leer la cantidad (ver
  // charla 2026-09-22: el stepper de cantidad no reaccionaba en la GORRA
  // GABARDINA, un producto sin tallas -- incrementMainQuantity/
  // decrementMainQuantity/setMainQuantity y sizeSum bailaban entero por
  // `sizes.length === 0`, dejando la cantidad congelada en 1 sin poder
  // cambiarla). Esta clave sintética NUNCA sale de aquí ni se guarda en
  // sizes_breakdown (ver buildDraftCartItem, que sigue usando `sizes`
  // real ahí para que el carrito/cotización no muestren una talla
  // inventada) -- solo sirve para que getSizeQty/setSizeQty tengan dónde
  // escribir. El resto de la UI (showSizes, "Tallas por color", el rango
  // de tallas de la ficha) sigue usando `sizes` real, que se queda vacío
  // como debe ser.
  const QTY_SIZES = sizes.length > 0 ? sizes : ["__sin_talla__"];

  // Con Multicolor apagado solo hay UN color en juego a la vez -- cambiar
  // de color ahí es solo "prefiero este otro color para el mismo pedido",
  // nunca un pedido nuevo, así que la cantidad/reparto por talla no debe
  // depender de CUÁL color esté seleccionado en ese momento (bug real
  // reportado: "agregué 10 piezas de negro pero cambié a otro color, se
  // deben quedar las 10 piezas"): con la clave siendo variant.id, cambiar
  // de color mostraba el reparto (vacío) de la nueva variante, ocultando
  // lo ya tecleado en la anterior. Con Multicolor ENCENDIDO cada color SÍ
  // necesita su propio reparto independiente (pedido explícito, ya
  // implementado) -- ahí sigue usando variant.id como siempre.
  const SINGLE_COLOR_QTY_KEY = "__single__";
  function sizeQtyKey(variant: ProductVariant) {
    return multicolor ? variant.id : SINGLE_COLOR_QTY_KEY;
  }

  function getSizeQty(variant: ProductVariant, size: string) {
    return sizeQuantities[sizeQtyKey(variant)]?.[size] ?? 0;
  }

  function setSizeQty(variant: ProductVariant, size: string, value: number) {
    const key = sizeQtyKey(variant);
    setSizeQuantities((prev) => ({
      ...prev,
      [key]: { ...prev[key], [size]: Math.max(0, value) },
    }));
  }

  function toggleMulticolor() {
    setMulticolor((m) => {
      const next = !m;
      if (next) {
        setSelectedColorIds([]); // al activar, arranca sin ninguna sección
        setColorPulse((p) => p + 1);
      }
      return next;
    });
  }

  function selectVariant(v: ProductVariant) {
    // La imagen de galería siempre sigue al último color tocado, en ambos modos.
    setSelectedVariant(v);
    setSelectedImage(0);
    if (multicolor) {
      setSelectedColorIds((prev) =>
        prev.includes(v.id) ? prev.filter((id) => id !== v.id) : [...prev, v.id]
      );
    }
  }

  const targetVariants = multicolor
    ? (selectedColorIds.map((id) => activeVariants.find((v) => v.id === id)).filter(Boolean) as ProductVariant[])
    : activeVariants.filter((v) => v.id === selectedVariant?.id);
  const targetKey = targetVariants.map((v) => v.id).join("|");

  const [sections, setSections] = useState<{ id: string; variant: ProductVariant; leaving: boolean }[]>(
    targetVariants.map((v) => ({ id: v.id, variant: v, leaving: false }))
  );

  useEffect(() => {
    setSections((prev) => {
      const targetIds = targetVariants.map((v) => v.id);
      const kept = prev.map((s) => (targetIds.includes(s.id) ? { ...s, leaving: false } : { ...s, leaving: true }));
      const existingIds = kept.map((s) => s.id);
      const additions = targetVariants
        .filter((v) => !existingIds.includes(v.id))
        .map((v) => ({ id: v.id, variant: v, leaving: false }));
      return [...kept, ...additions];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey]);

  function handleSectionExited(id: string) {
    setSections((prev) => prev.filter((s) => s.id !== id));
  }

  // Quitar un color del multicolor desde su propio bloque de tallas (bote
  // de basura junto a "PIEZAS") -- mismo efecto que destocarlo desde el
  // swatch de arriba (quitarlo de selectedColorIds dispara la animación de
  // salida de handleSectionExited de por sí), solo que más a la mano
  // mientras se está repartiendo tallas. Nunca deja en 0 colores: con uno
  // solo seleccionado, el multicolor deja de tener sentido (ver charla
  // 2026-09-19: "cuando me quede con 1 color pues no lo puedo eliminar").
  function removeColor(variantId: string) {
    if (selectedColorIds.length <= 1) return;
    setSelectedColorIds((prev) => prev.filter((id) => id !== variantId));
  }

  // Restaura el renglón correspondiente de este producto al volver a esta
  // página -- ej. con "Atrás" desde el Personalizador. Con
  // editarCartItemId (un renglón YA CONFIRMADO que se estaba editando) lee
  // ESE renglón exacto; sin él, cae al borrador "en progreso" (ver
  // productDraftCartItemId) como antes. Sin esto, cada vez que este
  // componente se vuelve a montar arranca en blanco (color/cantidad/
  // tallas en cero) aunque el carrito ya tuviera guardado lo que el
  // cliente había elegido (2 bugs reales reportados: primero con el
  // borrador, después con un renglón ya confirmado -- editarCartItemId
  // nunca se leía). Corre UNA sola vez, apenas el carrito ya hidrató desde
  // localStorage -- nunca antes (`cartItems` arranca vacío en el primer
  // render a propósito, ver CartContext) ni de nuevo después de esa
  // primera vez (evitaría pisar ediciones en vivo del cliente con el
  // draft viejo cada vez que el autoguardado de abajo actualiza `cartItems`).
  const restoredDraftRef = useRef(false);
  useEffect(() => {
    if (!hydrated || restoredDraftRef.current) return;
    restoredDraftRef.current = true;
    const draft = cartItems.find((i) => i.id === (editarCartItemId ?? productDraftCartItemId(product.id)));
    if (!draft || draft.variants.length === 0) return;

    const isMulticolor = draft.variants.length > 1;
    setMulticolor(isMulticolor);
    if (isMulticolor) setSelectedColorIds(draft.variants.map((v) => v.variant_id));

    const lastVariant = activeVariants.find((v) => v.id === draft.variants[draft.variants.length - 1].variant_id);
    if (lastVariant) setSelectedVariant(lastVariant);

    setSizeQuantities((prev) => {
      const next = { ...prev };
      draft.variants.forEach((v) => {
        const key = isMulticolor ? v.variant_id : SINGLE_COLOR_QTY_KEY;
        next[key] = { ...v.sizes_breakdown };
      });
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, cartItems, product.id]);

  // Fuente de verdad ÚNICA para la cantidad total: la suma real de piezas
  // repartidas por talla, en las secciones de color visibles. Ya no existe
  // un "quantity" independiente — el selector superior es un espejo/atajo
  // de esta suma, nunca un segundo estado que se pueda desincronizar.
  const sizeSum = sections
    .filter((s) => !s.leaving)
    .reduce((sum, s) => sum + QTY_SIZES.reduce((sSum, size) => sSum + getSizeQty(s.variant, size), 0), 0);
  // Con 0 piezas asignadas todavía, se muestra 1 como cantidad/precio de
  // referencia (nunca $0) — apenas el usuario asigna algo (por cualquier
  // vía: tallas o el selector superior), la cantidad real manda.
  const quantity = sizeSum > 0 ? sizeSum : 1;
  const unitPrice = getProductUnitPrice(resolveCosto(product.costo, quantity, product.costo_tiers), quantity, priceTiers, product.price_overrides);
  const totalPrice = unitPrice * quantity;
  // Talla que absorbe los +/- del selector superior de cantidad: la
  // primera talla de la primera sección visible. Al bajar, se descuenta
  // de la primera talla que tenga piezas asignadas (recorriendo secciones
  // y tallas en orden), para no dejar nunca un número negativo ni tocar
  // una talla vacía.
  const activeSections = sections.filter((s) => !s.leaving);

  // Mantiene sincronizado en el carrito el renglón "en curso" de este
  // producto (debounced 400ms) en cuanto el cliente ya asignó alguna
  // pieza real (cantidad/color/talla) -- pedido explícito: "también se
  // debe de guardar y agregar al carrito cuando ya seleccionó la
  // cantidad, color, talla de la prenda". Mismo id fijo que sigue usando
  // el Personalizador después (ver productDraftCartItemId) -- si el
  // cliente entra a personalizar, ese componente sigue actualizando este
  // MISMO renglón en vez de duplicarlo; si nunca llega a personalizar y
  // solo se va, el producto ya queda en el carrito con lo que eligió
  // aquí. Sin ninguna pieza asignada todavía (sizeSum === 0, antes de
  // tocar nada), no hay nada que guardar -- quita el renglón en vez de
  // dejar uno vacío.
  // Compartida entre el autoguardado (abajo) y "Agregar al carrito" directo
  // (ver handleAddToCartDirect) -- una sola fuente de verdad para armar el
  // renglón de 1-2, nunca dos copias de esta lógica que puedan divergir.
  function buildDraftCartItem(): CartItem {
    const id = editarCartItemId ?? productDraftCartItemId(product.id);
    // Con editarCartItemId (viniendo de "Atrás" mientras se editaba un
    // renglón YA CONFIRMADO), escribe DIRECTO sobre ese mismo renglón --
    // pedido explícito (ver charla 2026-09-16): usar siempre el id del
    // borrador aquí creaba un renglón fantasma aparte, y el cambio de
    // color/cantidad hecho en este paso nunca llegaba al renglón real.
    // Preserva su diseño/técnica/precio EXACTOS (nunca los pisa a
    // null/0 aquí) -- ese renglón ya tiene un diseño confirmado que este
    // paso no toca; solo se recalculan de verdad al volver a confirmar
    // en el Personalizador (ver handleAddToCart ahí).
    const existing = cartItems.find((i) => i.id === id);
    return {
      id,
      product,
      variants: activeSections.map((s) => ({
        variant_id: s.variant.id,
        color_name: s.variant.color_name,
        color_hex: s.variant.color_hex,
        // qty usa QTY_SIZES (incluye el bucket sintético de un producto
        // sin tallas reales) -- sizes_breakdown se queda con `sizes`
        // real, para que un producto sin tallas guarde {} de verdad, sin
        // filtrar la clave interna al carrito/cotización.
        qty: QTY_SIZES.reduce((sum, size) => sum + getSizeQty(s.variant, size), 0),
        sizes_breakdown: Object.fromEntries(sizes.map((size) => [size, getSizeQty(s.variant, size)])),
      })),
      total_quantity: quantity,
      technique_id: existing?.technique_id ?? null,
      technique: existing?.technique,
      num_elements: existing?.num_elements ?? 0,
      num_logo_elements: existing?.num_logo_elements,
      customization_snapshot: existing?.customization_snapshot ?? null,
      unit_price: existing?.unit_price ?? unitPrice,
      total_price: existing?.total_price ?? totalPrice,
    };
  }

  useEffect(() => {
    const id = editarCartItemId ?? productDraftCartItemId(product.id);
    const timer = setTimeout(() => {
      // Un renglón YA CONFIRMADO (editarCartItemId) nunca se quita solo
      // por bajar la cantidad a 0 -- eso sería borrar un pedido real que
      // el cliente ya había armado, solo por estar de paso editándolo.
      if (sizeSum <= 0 && !editarCartItemId) {
        removeItem(id);
        return;
      }
      if (sizeSum <= 0) return;
      upsertItem(buildDraftCartItem());
    }, 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.id, editarCartItemId, sizeSum, sizeQuantities, multicolor, quantity, unitPrice, totalPrice, sections]);

  // "Agregar al carrito" directo (sin personalizar) -- pedido explícito:
  // completar 1-2 y darle aquí debe dejar el renglón confirmado con eso
  // nada más, sin logo/técnica, en vez del link muerto a WhatsApp que
  // tenía antes este mismo botón.
  function handleAddToCartDirect(e: React.MouseEvent) {
    e.preventDefault();
    if (sizeSum <= 0) return;
    upsertItem(buildDraftCartItem());
    router.push("/carrito");
  }

  // 1 pieza ya es una cantidad válida y completa por sí sola: la sección
  // de tallas se muestra cuando hay algo real que repartir -- MÁS DE UNA
  // talla entre las que elegir (como siempre), O MÁS DE UN color activo
  // (Multicolor con 2+ colores elegidos, aunque el producto solo maneje
  // una talla "Único") -- sin esto, un producto de una sola talla pero
  // varios colores (ej. Tapete Century en Multicolor) no tenía ninguna
  // forma de decir cuántas piezas de CADA color quiere, ni de verlo
  // reflejado: el stepper de arriba solo escribe en la primera sección
  // (ver incrementMainQuantity/setMainQuantity), dejando el resto de
  // colores siempre en 0 sin que el cliente pudiera cambiarlo -- pedido
  // explícito ("para cualquier producto que tenga multicolor sí se debe
  // agregar la cantidad de producto de cada color"). Un producto de una
  // sola talla Y un solo color activo (el caso original que se pidió
  // ocultar) sigue sin mostrar nada -- el stepper de arriba ya alcanza.
  const showSizes = sizes.length > 1 || activeSections.length > 1;
  // Antes siempre true -- dejaba entrar al Personalizador sin haber
  // repartido ninguna talla (sizeSum=0). En ese momento no existe fila
  // "en curso" en el carrito (ver el efecto de sync de abajo, que BORRA
  // la fila si sizeSum<=0), así que sourceVariantsItem en PersonalizerClient
  // no encuentra nada y cae a su fallback de sizes_breakdown:{} -- esa
  // fila corrupta se queda para siempre, aunque el diseño sí se guarde
  // bien (son campos distintos). Mismo criterio que ya usa "Agregar al
  // carrito" (ver canPersonalize más abajo, charla 2026-10-05: "cuando le
  // doy atrás no tiene guardada la distribución de tallas").
  const canPersonalize = sizeSum > 0;
  function incrementMainQuantity() {
    const target = activeSections[0];
    if (!target) return;
    setSizeQty(target.variant, QTY_SIZES[0], getSizeQty(target.variant, QTY_SIZES[0]) + 1);
  }
  // Captura escribir un número directamente en el selector superior (en
  // vez de solo +/-). Reparte la diferencia con el mismo criterio que ya
  // usan los botones: si sube, todo el aumento va a la primera talla de
  // la primera sección (igual que "+"); si baja, se descuenta recorriendo
  // secciones/tallas en orden, tomando de cada una lo que tenga hasta
  // completar la diferencia (igual que "−", solo que de un solo golpe en
  // vez de una unidad a la vez). Nunca un segundo estado de cantidad --
  // sigue escribiendo en sizeQuantities, la misma fuente de verdad única.
  function setMainQuantity(newQtyRaw: number) {
    const newQty = Number.isFinite(newQtyRaw) && newQtyRaw > 0 ? Math.floor(newQtyRaw) : 1;
    const target = activeSections[0];
    if (!target) return;
    // Si hay más de una sección visible (Multicolor con varios colores),
    // las demás mantienen exactamente lo que ya tenían -- solo la primera
    // sección absorbe la diferencia, repartida parejo entre SUS tallas.
    const targetCurrentTotal = QTY_SIZES.reduce((sum, size) => sum + getSizeQty(target.variant, size), 0);
    const otherSectionsTotal = sizeSum - targetCurrentTotal;
    const targetNewTotal = Math.max(0, newQty - otherSectionsTotal);

    // Reparto lo más parejo posible entre todas las tallas: base entera
    // para todas, y el residuo (si no divide exacto) se le suma a las
    // primeras tallas, una unidad de más cada una -- nunca todo apilado
    // en una sola talla.
    const base = Math.floor(targetNewTotal / QTY_SIZES.length);
    const remainder = targetNewTotal % QTY_SIZES.length;
    const perSize = Object.fromEntries(QTY_SIZES.map((size, i) => [size, base + (i < remainder ? 1 : 0)]));

    setSizeQuantities((prev) => ({ ...prev, [sizeQtyKey(target.variant)]: perSize }));
  }
  function decrementMainQuantity() {
    for (const s of activeSections) {
      for (const size of QTY_SIZES) {
        const qty = getSizeQty(s.variant, size);
        if (qty > 0) {
          setSizeQty(s.variant, size, qty - 1);
          return;
        }
      }
    }
  }

  useEffect(() => {
    if (!editingMainQty) setMainQtyDraft(String(quantity));
  }, [quantity, editingMainQty]);

  useEffect(() => {
    if (editingMainQty) {
      mainQtyInputRef.current?.focus();
      mainQtyInputRef.current?.select();
    }
  }, [editingMainQty]);

  function commitMainQtyDraft() {
    const parsed = parseInt(mainQtyDraft, 10);
    if (!Number.isNaN(parsed)) setMainQuantity(parsed);
    setEditingMainQty(false);
  }
  // El promedio y la distribución consideran tanto las reseñas escritas
  // como las calificaciones "solo estrellas" (sin tarjeta de comentario).
  const allRatingValues = [...reviews.map((r) => r.rating), ...standaloneRatings];
  const totalRatingsCount = allRatingValues.length;
  const avgRating = totalRatingsCount ? allRatingValues.reduce((s, r) => s + r, 0) / totalRatingsCount : 0;
  const ratingCounts = [5, 4, 3, 2, 1].map((star) => allRatingValues.filter((r) => r === star).length);

  const sortedReviews = [...reviews].sort((a, b) => {
    if (reviewSort === "best") return b.rating - a.rating || b.date.getTime() - a.date.getTime();
    if (reviewSort === "worst") return a.rating - b.rating || b.date.getTime() - a.date.getTime();
    return b.date.getTime() - a.date.getTime();
  });

  function handleSendQuickRating() {
    if (quickRating === 0) return;
    setStandaloneRatings((prev) => [...prev, quickRating]);
    setQuickRating(0);
  }

  function handlePublishReview(data: { rating: number; comment: string }) {
    setReviews((prev) => [
      { id: `${Date.now()}`, name: "Tú", rating: data.rating, comment: data.comment, date: new Date() },
      ...prev,
    ]);
  }

  // Link a "Personalizar producto": el color (o colores, en modo
  // Multicolor) ya se eligió arriba ("1. Selecciona Color"/"Multicolor")
  // -- se pasan como query params para que el Personalizador los reciba y
  // nunca vuelva a preguntar. `colors` solo se manda con Multicolor
  // encendido Y más de un color elegido (PersonalizerClient trata "un solo
  // color" igual con o sin `colors`, así que no hace falta mandarlo en ese
  // caso). Si el color "activo" (`selectedVariant`, el último tocado) fue
  // desmarcado de `selectedColorIds` sin cambiar de `multicolor`, se usa el
  // primero de la lista en su lugar, para que el color inicial del
  // Personalizador siempre esté entre los que la barra va a mostrar.
  const multicolorIds = multicolor && selectedColorIds.length > 1 ? selectedColorIds : null;
  const personalizarVariantId =
    multicolorIds && selectedVariant && !multicolorIds.includes(selectedVariant.id)
      ? multicolorIds[0]
      : selectedVariant?.id;
  const personalizarParams = new URLSearchParams();
  if (personalizarVariantId) personalizarParams.set("variant", personalizarVariantId);
  if (multicolorIds) personalizarParams.set("colors", multicolorIds.join(","));
  // Solo tiene sentido preguntar/mandar esto con 2+ colores de verdad --
  // con 1 solo "distinto por color" no significa nada.
  if (multicolorIds && !mismoDiseno) personalizarParams.set("porColor", "1");
  // La cantidad ya elegida en "2. Selecciona Cantidad" pasa también, para
  // que el Personalizador arranque con ella en vez de resetear a 1 --
  // confirmado explícitamente con el usuario.
  personalizarParams.set("qty", String(quantity));
  const personalizarQuery = personalizarParams.toString();
  const personalizarHref = `/producto/${product.id}/personalizar${personalizarQuery ? `?${personalizarQuery}` : ""}`;

  // Microinteracción minimalista (pedido explícito, reemplaza POR
  // COMPLETO la versión anterior "MAGIC SWEEP" -- nada de partículas,
  // destellos, franjas de color ni flash coral, "casi invisible pero
  // MUY refinada", inspirada en Apple/Stripe/Linear): compresión (scale
  // 0.98, ~100ms) -> una línea de luz blanca extremadamente fina que
  // recorre el borde del botón de izquierda a derecha UNA SOLA VEZ (ver
  // el <span aria-hidden> más abajo) -> el botón vuelve a su estado
  // normal -> navega ~280ms después del clic (dentro del rango
  // 250-300ms pedido). preventDefault SIEMPRE: la navegación la dispara
  // este handler con router.push, nunca el <Link> directo. La línea de
  // luz se desmonta sola al terminar -- nunca queda un borde luminoso
  // permanente.
  function handlePersonalizeClick(e: React.MouseEvent) {
    e.preventDefault();
    if (!canPersonalize || personalizeAnimating) return;
    // Guarda la fila YA, aquí mismo -- no esperar al efecto con debounce
    // (más abajo) que normalmente la escribe solo, por si el clic llega
    // antes de que ese debounce dispare. Sin esto, el Personalizador
    // podía montar sin encontrar sourceVariantsItem y caer a su fallback
    // sin tallas (ver charla 2026-10-05).
    upsertItem(buildDraftCartItem());
    setPersonalizeAnimating(true);
    window.setTimeout(() => {
      setPersonalizeAnimating(false);
      router.push(personalizarHref);
    }, 280);
  }

  return (
    <div className="max-w-6xl mx-auto px-4 py-4 sm:px-6 lg:px-8">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-12">
        {/* ── Galería ── */}
        <div>
          {/* Antes aspect-square (tan alta como ancha) -- con el ancho real
              de esta columna eso empujaba las miniaturas de abajo fuera de
              la pantalla. Altura fija más baja en su lugar; object-contain
              en la <img> de dentro sigue mostrando la foto completa sin
              recortarla, solo con un poco más de margen arriba/abajo. */}
          <div className="h-[510px] rounded-[28px] overflow-hidden bg-white border border-[#F1F1F1] shadow-[0_20px_60px_rgba(0,0,0,0.05)] relative">
            {/* Halos de profundidad — iluminación ambiental muy sutil detrás del producto */}
            <div
              className="absolute inset-0 pointer-events-none"
              style={{ background: "radial-gradient(circle at 50% 45%, rgba(87,224,217,0.055), transparent 70%)" }}
            />
            <div
              className="absolute inset-0 pointer-events-none"
              style={{ background: "radial-gradient(circle at 50% 45%, rgba(255,255,255,0.5), transparent 55%)" }}
            />
            {images[selectedImage] ? (
              <div
                className={`absolute cursor-zoom-in ${images[selectedImage] === modelShotUrl ? "inset-[2%]" : "inset-[9%]"}`}
                onClick={() => setLightboxOpen(true)}
              >
                {/* <img> plano a propósito, no next/image -- el optimizador de
                    Next falla ("isn't a valid image") con los ejes reales que
                    traen acento en el nombre de archivo (ej. "ATRÁS N.png"),
                    aunque el archivo es válido y el servidor estático lo
                    sirve bien; un <img> normal no pasa por ese optimizador y
                    evita el bug por completo, tanto para estos archivos
                    locales como para las fotos ya alojadas en Supabase. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={images[selectedImage]}
                  alt={`${product.name} — ${selectedVariant?.color_name}`}
                  className="absolute inset-0 h-full w-full object-contain"
                />
              </div>
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-teal-light to-gray-100">
                <span className="text-5xl font-display font-bold text-primary opacity-30 select-none">
                  {product.name.slice(0, 2).toUpperCase()}
                </span>
              </div>
            )}
          </div>

          {images.length > 1 && (
            // flex-wrap (no overflow-x-auto): antes las miniaturas se
            // desbordaban del contenedor -- sin overflow-x-auto propio,
            // ese desborde terminaba corriendo el scroll HORIZONTAL de
            // toda la página para poder verlas, algo que el usuario ni
            // siquiera notaba que podía hacer ("se tiene que deslizar...
            // es un poco complicado"). Envolver a una segunda fila
            // elimina la necesidad de deslizar nada.
            <div className="flex flex-wrap" style={{ gap: GAP_THUMB_GAP, marginTop: GAP_IMG_TO_THUMBS }}>
              {images.map((url, i) => (
                <button
                  key={url}
                  onClick={() => setSelectedImage(i)}
                  className={`relative w-[78px] h-[78px] flex-shrink-0 rounded-full overflow-hidden border-2 bg-white shadow-md transition-colors ${
                    i === selectedImage ? "border-primary" : "border-white hover:border-gray-300"
                  }`}
                >
                  {/* object-contain (no cover): el producto completo debe
                      verse dentro del círculo, sin recortarlo -- antes se
                      veía solo un acercamiento de una parte de la prenda. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt="" className="absolute inset-0 h-full w-full object-contain p-1.5" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* ── Info ── */}
        {/* Cada bloque trae su propio marginTop en vez de un space-y
            compartido -- pedido explícito (ver charla 2026-09-16): así el
            ajustador puede escalar TODOS los espacios a la vez (mismo
            GAP_LONG/GAP_SHORT que se usan más abajo) sin perder la
            relación entre los cortos y los largos. */}
        <div>
          <div>
            {/* Reemplaza el breadcrumb de arriba de la página ("Catálogo ›
                Sudadera Ocean") -- pedido explícito (ver charla
                2026-09-16): esta misma línea ya cumplía "dónde estoy", solo
                le faltaba el link a Catálogo para ser un breadcrumb
                completo. Quitar el otro ahorra el espacio que empujaba las
                miniaturas fuera del viewport. */}
            <p className="text-[13px] text-ui-gray" style={{ marginBottom: GAP_SHORT }}>
              <Link href="/catalogo" className="transition-colors duration-200 hover:text-primary active:text-primary">
                Catálogo
              </Link>
              <span className="mx-1.5">›</span>
              {product.category?.slug ? (
                <Link
                  href={`/catalogo?categoria=${product.category.slug}`}
                  className="transition-colors duration-200 hover:text-primary active:text-primary"
                >
                  {product.category.name}
                </Link>
              ) : (
                product.category?.name
              )}
            </p>
            {/* 1px más chica en ambos breakpoints -- pedido explícito (ver
                charla 2026-09-16), para compensar la holgura nueva de los
                CTAs de abajo sin que vuelva a hacer falta scroll. */}
            <h1 className="font-display font-extrabold text-[23px] sm:text-[29px] text-foreground uppercase tracking-tight">{product.name}</h1>
            <p className="text-[11px] text-ui-gray" style={{ marginTop: GAP_SHORT }}>{product.sku}</p>
          </div>

          {product.description && (
            <p className="text-[13px] text-ui-gray leading-[1.5]" style={{ marginTop: GAP_LONG }}>{product.description}</p>
          )}

          {/* Info row */}
          <div className="flex gap-x-6 text-[13px] text-foreground" style={{ marginTop: GAP_LONG }}>
            <div className="flex-1 flex flex-col gap-3">
              {product.composition && (
                <span className="flex items-start gap-1.5">
                  <ThreadIcon className="mt-0.5 shrink-0" />
                  <span>
                    <span className="font-semibold">Composición:</span> {product.composition}
                  </span>
                </span>
              )}
              {sizes.length > 0 && (
                <span className="flex items-center gap-1.5">
                  <RulerIcon />
                  <span>
                    <span className="font-semibold">Tallas:</span>{" "}
                    {sizes.length > 1 ? `${sizes[0]} - ${sizes[sizes.length - 1]}` : sizes[0]}
                  </span>
                </span>
              )}
            </div>
            <div className="flex-1 flex flex-col gap-3">
              <InfoLink icon={<DocIcon />} label="Ficha técnica" onClick={() => setFichaTecnicaOpen(true)} />
              {hasSizeGuide && (
                <InfoLink icon={<RulerIcon />} label={sizeGuideLabel} onClick={() => setSizeGuideOpen(true)} />
              )}
            </div>
          </div>

          {/* Género — solo si el producto realmente separa 2+ géneros */}
          {hasGenders && (
            <div style={{ marginTop: GAP_LONG }}>
              <p className="text-[13px] font-semibold text-foreground" style={{ marginBottom: GAP_SHORT }}>
                Género
              </p>
              <div className="inline-flex rounded-full border border-ui-border bg-[#fafafa] p-1">
                {availableGenders.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setSelectedGender(g)}
                    className={`rounded-full px-5 py-2 text-[13px] font-semibold capitalize transition-colors ${
                      selectedGender === g ? "bg-primary text-primary-dark" : "text-ui-gray"
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Color selector */}
          {activeVariants.length > 0 && (
            <div style={{ marginTop: GAP_LONG }}>
              <div className="flex items-center justify-between" style={{ marginBottom: GAP_SHORT }}>
                <p className="text-[13px] font-semibold text-foreground">
                  1. Selecciona Color: <span className="font-normal text-ui-gray">{selectedVariant?.color_name}</span>
                </p>
                {/* Un producto de un solo color no tiene nada que combinar --
                    el switch "Multicolor" (elegir varios colores a la vez
                    para personalizar cada uno por separado) no tiene sentido
                    sin al menos una segunda opción. */}
                {activeVariants.length > 1 && (
                  <MulticolorSwitch checked={multicolor} pulse={colorPulse} onToggle={toggleMulticolor} />
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {activeVariants.map((v, i) => {
                  const isHighlighted = multicolor ? selectedColorIds.includes(v.id) : selectedVariant?.id === v.id;
                  return (
                    <button
                      key={`${v.id}-${colorPulse}`}
                      onClick={() => selectVariant(v)}
                      title={v.color_name}
                      style={{
                        backgroundColor: v.color_hex,
                        animationDelay: colorPulse > 0 ? `${i * 40}ms` : undefined,
                      }}
                      className={`w-8 h-8 rounded-full border-2 transition-all duration-[250ms] ease-in-out ${
                        colorPulse > 0 ? "animate-swatch-wow" : ""
                      } ${
                        isHighlighted
                          ? "border-primary scale-110 ring-2 ring-primary/30 shadow-[0_0_0_4px_rgba(87,224,217,0.12)]"
                          : "border-white ring-1 ring-ui-border hover:scale-105"
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* Cantidad + precio */}
          <div className="flex items-center justify-between" style={{ marginTop: GAP_LONG }}>
            <div>
              <p className="text-[13px] font-semibold text-foreground" style={{ marginBottom: GAP_SHORT }}>2. Selecciona Cantidad</p>
              <div className="flex items-center gap-4 bg-gray-50 border border-ui-border rounded-full px-2 py-1.5 w-fit">
                <button
                  type="button"
                  onClick={decrementMainQuantity}
                  aria-label="Restar"
                  className="w-7 h-7 flex items-center justify-center text-lg text-primary hover:scale-105 active:scale-90 transition-transform duration-150"
                >
                  −
                </button>
                {editingMainQty ? (
                  <input
                    ref={mainQtyInputRef}
                    type="text"
                    inputMode="numeric"
                    value={mainQtyDraft}
                    onChange={(e) => setMainQtyDraft(e.target.value.replace(/[^0-9]/g, ""))}
                    onBlur={commitMainQtyDraft}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                    }}
                    className="text-sm font-medium text-foreground w-8 text-center bg-transparent outline-none"
                  />
                ) : (
                  <span
                    key={quantity}
                    onClick={() => {
                      setMainQtyDraft(String(quantity));
                      setEditingMainQty(true);
                    }}
                    className="text-sm font-medium text-foreground w-8 text-center animate-badge-in cursor-text"
                  >
                    {quantity}
                  </span>
                )}
                <button
                  type="button"
                  onClick={incrementMainQuantity}
                  aria-label="Sumar"
                  className="w-7 h-7 flex items-center justify-center text-lg text-primary hover:scale-105 active:scale-90 transition-transform duration-150"
                >
                  +
                </button>
              </div>
            </div>
            <div className="text-right">
              {/* Volteado -- pedido explícito (ver charla 2026-09-16): el
                  unitario en negritas arriba (es el precio real que ve el
                  cliente por pieza), el total en gris abajo. Antes era al
                  revés. */}
              <p className="text-[29px] font-extrabold text-foreground tracking-tight">
                {formatMXN(unitPrice)} <span className="text-sm font-normal text-ui-gray">MXN</span>
              </p>
              <p className="text-[11px] text-ui-gray" style={{ marginTop: GAP_SHORT }}>IVA incluido c/u</p>
              <p className="text-[11px] text-ui-gray">Total: {formatMXN(totalPrice)}</p>
            </div>
          </div>

          <div style={{ marginTop: GAP_LONG }}>
            <VolumePricingLadder
              tiers={priceTiers}
              costo={product.costo}
              costoTiers={product.costo_tiers}
              overrides={product.price_overrides}
              quantity={quantity}
              onSelectTier={setMainQuantity}
            />
          </div>

          {/* Tallas por color — visibles siempre que el producto maneje
              tallas. 1 pieza ya es una cantidad válida y completa: no hay
              ningún paso de confirmación ni un quantity > 1 de por medio. */}
          {showSizes && (
            <div className="space-y-2" style={{ marginTop: GAP_QTY_TO_TALLAS }}>
              <div className="space-y-3">
                {sections.map((s) => (
                  <AnimatedSizeSection
                    key={s.id}
                    leaving={s.leaving}
                    onExited={() => handleSectionExited(s.id)}
                  >
                    <p className="text-[13px] font-semibold text-foreground" style={{ marginBottom: GAP_TALLAS_LABEL }}>Tallas - {s.variant.color_name}</p>
                    <div className="flex items-center gap-3 flex-nowrap">
                      {/* Con una sola talla real ("Único"), el chip +/- de
                          abajo sería el mismo número que la tarjeta de total
                          de al lado -- redundante, y encima ninguno de los
                          dos dejaba escribir la cantidad directamente. Se
                          salta el chip por completo y la tarjeta de total
                          pasa a ser el único control, editable con un clic
                          (ver TotalPzasCard) -- pedido explícito: "que el
                          usuario pueda agregar manualmente la cantidad". Con
                          2+ tallas reales, el chip por talla sigue igual de
                          siempre (sí hace falta repartir entre tallas). */}
                      {sizes.length > 1 &&
                        sizes.map((size) => (
                          <div
                            key={size}
                            className="flex flex-col items-center justify-center w-[58px] h-[58px] shrink-0 rounded-[16px] bg-white shadow-[0_8px_28px_rgba(15,23,42,0.05),0_2px_8px_rgba(15,23,42,0.03)] transition-all duration-200 ease-out hover:shadow-[0_14px_34px_rgba(15,23,42,0.08),0_4px_12px_rgba(15,23,42,0.05)] hover:-translate-y-[3px]"
                          >
                            <span className="font-display font-bold text-[15px] text-primary text-center">{size}</span>
                            <SizeCounter
                              qty={getSizeQty(s.variant, size)}
                              onChange={(next) => setSizeQty(s.variant, size, next)}
                            />
                          </div>
                        ))}
                      <TotalPzasCard
                        total={sizes.reduce((sum, size) => sum + getSizeQty(s.variant, size), 0)}
                        onChange={sizes.length === 1 ? (next) => setSizeQty(s.variant, sizes[0], next) : undefined}
                      />
                      {multicolor && (
                        <button
                          type="button"
                          onClick={() => removeColor(s.variant.id)}
                          disabled={selectedColorIds.length <= 1}
                          title={selectedColorIds.length <= 1 ? "Necesitas al menos 1 color" : `Quitar ${s.variant.color_name}`}
                          className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-ui-gray hover:text-red-500 hover:bg-red-50 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-ui-gray disabled:cursor-not-allowed transition-colors"
                        >
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0-1 14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2L4 6h16Z" />
                          </svg>
                        </button>
                      )}
                    </div>
                  </AnimatedSizeSection>
                ))}
              </div>
            </div>
          )}

          {/* CTAs -- "Minimal Sólido" (pedido explícito, reemplaza el
              tratamiento glass/degradado de antes): color sólido
              únicamente, sin degradados/glass/glow. Estructura/texto/
              tamaño/posición/separación/lógica intactos -- mismo Link/
              anchor, mismo href de siempre. Ambos botones se quedan en el
              MISMO turquesa (decisión explícita ya tomada antes: "no usar
              otro color adicional" -- este ajuste solo cambia la técnica
              visual a sólida, no el color). */}
          {/* mt/mb inline pisan el space-y del padre -- ver charla
              2026-09-16. El intento anterior (32px arriba y abajo) empujó
              los botones fuera del viewport otra vez -- los 44px que
              agregaba superaban por mucho lo que los ajustes de
              tipografía de arriba lograban recuperar (~8-10px). Bajado a
              un valor mucho más conservador. */}
          {/* Pregunta explícita antes de personalizar -- solo tiene sentido
              con 2+ colores elegidos de verdad (con 1 solo no hay nada que
              "combinar"). Mockup aprobado, ver charla 2026-09-19: cambia
              cómo se cotiza la impresión después (mismo montaje sobre la
              cantidad combinada vs. uno por color). */}
          {multicolor && selectedColorIds.length > 1 && (
            <div className="rounded-2xl border border-ui-border bg-white p-4" style={{ marginTop: GAP_CTA_TOP }}>
              <p className="text-sm font-semibold text-foreground mb-2.5">¿Mismo diseño para todos los colores?</p>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setMismoDiseno(true)}
                  className={`text-left rounded-xl border-2 px-3 py-2.5 transition-colors ${
                    mismoDiseno ? "border-primary bg-primary/5" : "border-ui-border hover:border-primary/40"
                  }`}
                >
                  <p className="text-[13px] font-semibold text-foreground">Mismo diseño</p>
                  <p className="text-[11px] text-ui-gray mt-0.5">Un solo montaje de impresión, sobre las {quantity} piezas combinadas.</p>
                </button>
                <button
                  type="button"
                  onClick={() => setMismoDiseno(false)}
                  className={`text-left rounded-xl border-2 px-3 py-2.5 transition-colors ${
                    !mismoDiseno ? "border-primary bg-primary/5" : "border-ui-border hover:border-primary/40"
                  }`}
                >
                  <p className="text-[13px] font-semibold text-foreground">Distinto por color</p>
                  <p className="text-[11px] text-ui-gray mt-0.5">Personalizas cada color aparte -- la impresión se cotiza por color.</p>
                </button>
              </div>
            </div>
          )}

          <div className="flex gap-3" style={{ marginTop: GAP_CTA_TOP, marginBottom: GAP_CTA_BOTTOM }}>
            <Link
              href={personalizarHref}
              aria-disabled={!canPersonalize}
              tabIndex={canPersonalize ? undefined : -1}
              onClick={handlePersonalizeClick}
              className={`relative flex-1 flex items-center justify-center py-3.5 rounded-full bg-primary text-white font-semibold text-sm transition-all duration-200 ease-out ${
                canPersonalize
                  ? "shadow-[0_4px_14px_rgba(87,224,217,0.28)] hover:-translate-y-0.5 hover:bg-primary-dark hover:shadow-[0_6px_18px_rgba(87,224,217,0.4)] active:scale-[0.98]"
                  : "opacity-40 cursor-not-allowed pointer-events-none"
              }`}
              style={
                personalizeAnimating
                  ? {
                      // ÚNICO efecto sobre el propio botón: microcompresión,
                      // scale(0.98), ~100ms -- "sin deformar el botón" (el
                      // keyframe solo toca `transform`, nunca width/height/
                      // border-radius). Ya no hay flash de color de ningún
                      // tipo (pedido explícito: "NO flash coral", "NO
                      // cambios bruscos de color") -- el fondo turquesa
                      // sólido se queda exactamente igual todo el tiempo.
                      animation: "merchyButtonPress 100ms ease-out",
                    }
                  : undefined
              }
            >
              {/* Único detalle decorativo -- aria-hidden, se desmonta solo
                  apenas termina (nunca queda un borde luminoso permanente).
                  Nunca toca el diseño permanente del botón (turquesa, ver
                  arriba). Pedido explícito: "casi invisible pero MUY
                  refinada" -- inspirada en Apple/Stripe/Linear, sin
                  partículas/destellos/ondas/glow de ningún tipo. */}
              {personalizeAnimating && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-0 rounded-full overflow-hidden"
                  style={{
                    // Técnica de "borde con recorte": el padding define el
                    // grosor de la línea visible (1px, extremadamente fina),
                    // y el mask XOR oculta todo menos ese anillo -- así el
                    // parche de luz de adentro (ver más abajo) solo se ve
                    // ahí, nunca como un glow sobre toda la superficie ni
                    // como algo que cambia la forma del botón.
                    padding: 1,
                    WebkitMask: "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
                    WebkitMaskComposite: "xor",
                    maskComposite: "exclude",
                  }}
                >
                  {/* Un solo parche de luz blanca, angosto y suave, que
                      recorre esa línea de izquierda a derecha UNA SOLA VEZ
                      (la keyframe no tiene `infinite`) y se apaga -- nunca
                      un borde luminoso que se queda. Al pasar por cada
                      punto x, ilumina simultáneamente el borde de arriba y
                      el de abajo en ese punto (ambos forman parte del mismo
                      anillo delgado), leyéndose como una sola línea de luz
                      recorriendo el contorno. */}
                  <span
                    className="absolute inset-y-0"
                    style={{
                      width: "20%",
                      background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.55), transparent)",
                      animation: "merchyBorderTravel 260ms ease-in-out both",
                    }}
                  />
                </span>
              )}
              <span className="relative z-10">Personalizar producto</span>
            </Link>
            <button
              type="button"
              onClick={handleAddToCartDirect}
              disabled={sizeSum <= 0}
              className={`flex-1 flex items-center justify-center py-3.5 rounded-full bg-primary text-white font-semibold text-sm transition-all duration-200 ease-out ${
                sizeSum > 0
                  ? "shadow-[0_4px_14px_rgba(87,224,217,0.28)] hover:-translate-y-0.5 hover:bg-primary-dark hover:shadow-[0_6px_18px_rgba(87,224,217,0.4)] active:scale-[0.98]"
                  : "opacity-40 cursor-not-allowed"
              }`}
            >
              Agregar al carrito
            </button>
          </div>
        </div>
      </div>

      {/* ── Reseñas ── */}
      <div className="mt-14 bg-white rounded-2xl border border-ui-border p-8">
        <div className="flex items-center justify-between mb-6">
          <h2 className="font-display font-bold text-lg text-foreground">Calificaciones y Reseñas</h2>
          <button
            type="button"
            onClick={() => {
              setModalInitialRating(0);
              setReviewModalOpen(true);
            }}
            className="text-sm font-semibold text-ui-gray hover:text-primary-dark transition-colors duration-200"
          >
            Escribir una reseña
          </button>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-8">
          <div>
            <p className="flex items-center gap-2 text-3xl font-bold text-foreground">
              {avgRating.toFixed(1)}
              <span className="flex text-amber-400">
                {[1, 2, 3, 4, 5].map((i) => (
                  <StarIcon key={i} className="w-5 h-5" />
                ))}
              </span>
            </p>
            <p className="text-sm text-ui-gray mb-4">
              Basado en {totalRatingsCount} {totalRatingsCount === 1 ? "calificación" : "calificaciones"}
            </p>
            <div className="space-y-1.5 mb-6">
              {[5, 4, 3, 2, 1].map((star, i) => (
                <div key={star} className="flex items-center gap-2 text-xs text-ui-gray">
                  <span className="w-2">{star}</span>
                  <StarIcon className="w-3 h-3 text-amber-400" />
                  <div className="flex-1 h-2 rounded-full bg-gray-100 overflow-hidden">
                    <div
                      className="h-full bg-amber-400 transition-all duration-300 ease-out"
                      style={{ width: `${totalRatingsCount ? (ratingCounts[i] / totalRatingsCount) * 100 : 0}%` }}
                    />
                  </div>
                  <span className="w-4 text-right">{ratingCounts[i]}</span>
                </div>
              ))}
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground mb-2">Califica este producto</p>
              <StarRatingInput value={quickRating} onSelect={setQuickRating} />
              {quickRating > 0 && (
                <div className="mt-3 space-y-2">
                  <button
                    type="button"
                    onClick={handleSendQuickRating}
                    className="py-2 px-5 rounded-full bg-[#282B34] text-white font-semibold text-xs shadow-[0_4px_16px_rgba(40,43,52,0.15)] hover:shadow-[0_8px_24px_rgba(40,43,52,0.22)] hover:opacity-90 transition-all duration-300 ease-in-out"
                  >
                    Enviar calificación
                  </button>
                  <p className="text-xs text-ui-gray">
                    ¿Quieres compartir más detalles?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setModalInitialRating(quickRating);
                        setQuickRating(0);
                        setReviewModalOpen(true);
                      }}
                      className="font-semibold text-primary-dark hover:text-primary transition-colors duration-200 underline underline-offset-2"
                    >
                      Escribe una reseña.
                    </button>
                  </p>
                </div>
              )}
            </div>
          </div>
          <div>
            {sortedReviews.length === 0 ? (
              <p className="text-sm text-ui-gray">Sé el primero en dejar una reseña.</p>
            ) : (
              <>
            <div className="flex items-center justify-end mb-3">
              <select
                value={reviewSort}
                onChange={(e) => setReviewSort(e.target.value as "recent" | "best" | "worst")}
                className="text-xs text-ui-gray border border-ui-border rounded-full px-3 py-1.5 bg-white focus:outline-none focus:border-primary transition-colors duration-200"
              >
                <option value="recent">Más recientes</option>
                <option value="best">Mejor calificadas</option>
                <option value="worst">Menor calificación</option>
              </select>
            </div>
            <div className="divide-y divide-ui-border">
              {sortedReviews.map((r) => (
                <div
                  key={r.id}
                  className="py-4 first:pt-0 flex gap-3 px-2 -mx-2 rounded-xl transition-all duration-[250ms] ease-in-out hover:-translate-y-0.5 hover:shadow-[0_10px_28px_rgba(0,0,0,0.05)]"
                >
                  <div className="w-10 h-10 rounded-full bg-gray-200 flex-shrink-0 flex items-center justify-center text-xs font-semibold text-ui-gray">
                    {getInitials(r.name)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-foreground">{r.name}</p>
                      <p className="text-xs text-ui-gray shrink-0">{formatReviewDate(r.date)}</p>
                    </div>
                    <p className="flex text-amber-400 mb-1">
                      {Array.from({ length: r.rating }).map((_, i) => (
                        <StarIcon key={i} />
                      ))}
                    </p>
                    <p className="text-sm text-ui-gray">{r.comment}</p>
                  </div>
                </div>
              ))}
            </div>
              </>
            )}
          </div>
        </div>
      </div>

      <InfoModal
        open={sizeGuideOpen}
        onClose={() => setSizeGuideOpen(false)}
        imgSrc={sizeGuideSrc}
        alt={sizeGuideLabel}
      />
      {lightboxOpen && images.length > 0 && (
        <GalleryLightbox
          images={images}
          index={selectedImage}
          onIndexChange={setSelectedImage}
          onClose={() => setLightboxOpen(false)}
        />
      )}
      {fichaTecnicaOpen && (
        <FichaTecnicaModal
          open={fichaTecnicaOpen}
          onClose={() => setFichaTecnicaOpen(false)}
          item={buildDraftCartItem()}
        />
      )}
      <ReviewModal
        open={reviewModalOpen}
        onClose={() => setReviewModalOpen(false)}
        initialRating={modalInitialRating}
        onSubmit={handlePublishReview}
      />
    </div>
  );
}
