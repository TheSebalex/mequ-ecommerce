import { Link } from 'react-router-dom';

export default function AuthLayout({ title, subtitle, children, wide = false, footer }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <div className={`w-full ${wide ? 'max-w-3xl' : 'max-w-md'}`}>
        <Link to="/ingresar" className="mb-6 flex items-center justify-center gap-2 font-display text-xl text-ink">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-principal text-white">
            <span className="pi pi-shop" />
          </span>
          Comercio
        </Link>
        <div className="rounded-3xl border border-line bg-card p-6 shadow-sm sm:p-8">
          <h1 className="font-display text-2xl text-ink">{title}</h1>
          {subtitle ? <p className="mt-1 text-sm text-muted">{subtitle}</p> : null}
          <div className="mt-6">{children}</div>
        </div>
        {footer ? <p className="mt-5 text-center text-sm text-muted">{footer}</p> : null}
      </div>
    </div>
  );
}
