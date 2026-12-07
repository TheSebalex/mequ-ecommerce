// Punto de partida al «Personalizar» un bloque predeterminado: reproduce su aspecto con plantilla + Tailwind (clases
// ligadas al tema --sf-*), para que el comerciante edite sobre algo que ya funciona. Los valores del bloque
// (title, items…) llegan como variables de la plantilla; las consultas traen datos de la tienda.
const q = (id, model, limit, extra = {}) => ({ id, model, limit, sort: [], filter: { type: 'group', op: 'and', not: false, items: [] }, ...extra });

export const DEFAULT_TEMPLATES = {
  Hero: {
    html: `<section class="flex min-h-[460px] items-center">
  <div class="mx-auto grid w-full max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 md:grid-cols-2">
    <div>
      {{#if eyebrow}}<p class="mb-3 text-xs font-semibold uppercase tracking-widest text-sf-primary">{{eyebrow}}</p>{{/if}}
      <h1 class="font-sf-heading text-4xl font-extrabold leading-tight tracking-tight text-sf-text sm:text-5xl">{{title}}</h1>
      {{#if subtitle}}<p class="mt-4 max-w-xl text-base leading-relaxed text-sf-muted sm:text-lg">{{subtitle}}</p>{{/if}}
      <div class="mt-7 flex flex-wrap gap-3">
        {{#if ctaLabel}}<a href="{{ctaHref}}" class="inline-flex items-center justify-center rounded-sf bg-sf-primary px-5 py-2.5 text-sm font-semibold text-sf-on-primary hover:opacity-90">{{ctaLabel}}</a>{{/if}}
        {{#if secondaryLabel}}<a href="{{secondaryHref}}" class="inline-flex items-center justify-center rounded-sf border border-sf-text/20 px-5 py-2.5 text-sm font-semibold text-sf-text hover:bg-sf-text/5">{{secondaryLabel}}</a>{{/if}}
      </div>
    </div>
    <div class="aspect-[4/3] overflow-hidden rounded-sf bg-sf-primary-soft">
      {{#if imageUrl}}<img src="{{imageUrl}}" alt="{{title}}" class="h-full w-full object-cover">{{/if}}
    </div>
  </div>
</section>`,
    css: '',
    queries: [],
  },
  Banner: {
    html: `<div class="bg-sf-primary px-4 py-3 text-center text-sm font-semibold text-sf-on-primary">
  {{text}}
  {{#if ctaLabel}}<a href="{{ctaHref}}" class="ml-3 underline">{{ctaLabel}}</a>{{/if}}
</div>`,
    css: '',
    queries: [],
  },
  RichText: {
    html: `<section class="mx-auto max-w-3xl px-4 py-12 text-sf-text">
  {{#if heading}}<h2 class="font-sf-heading text-2xl font-bold sm:text-3xl">{{heading}}</h2>{{/if}}
  <p class="mt-3 leading-relaxed text-sf-muted">{{body}}</p>
</section>`,
    css: '',
    queries: [],
  },
  Features: {
    html: `<section class="mx-auto max-w-6xl px-4 py-12">
  {{#if title}}<h2 class="mb-6 text-center font-sf-heading text-2xl font-bold text-sf-text sm:text-3xl">{{title}}</h2>{{/if}}
  <div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
    {{#each items}}
    <div class="rounded-sf border border-sf-text/10 bg-sf-bg p-6 shadow-sm">
      <p class="text-3xl">{{icon}}</p>
      <h3 class="mt-3 font-semibold text-sf-text">{{title}}</h3>
      <p class="mt-1 text-sm text-sf-muted">{{text}}</p>
    </div>
    {{/each}}
  </div>
</section>`,
    css: '',
    queries: [],
  },
  Faq: {
    html: `<section class="mx-auto max-w-3xl px-4 py-12">
  {{#if title}}<h2 class="mb-6 font-sf-heading text-2xl font-bold text-sf-text">{{title}}</h2>{{/if}}
  {{#each items}}
  <details class="mb-2 rounded-sf border border-sf-text/10 bg-sf-bg p-4">
    <summary class="cursor-pointer font-semibold text-sf-text">{{q}}</summary>
    <p class="mt-2 text-sm text-sf-muted">{{a}}</p>
  </details>
  {{/each}}
</section>`,
    css: '',
    queries: [],
  },
  CategoryList: {
    html: `<section class="mx-auto max-w-6xl px-4 py-10">
  {{#if title}}<h2 class="mb-4 font-sf-heading text-2xl font-bold text-sf-text">{{title}}</h2>{{/if}}
  <div class="flex flex-wrap gap-2">
    {{#each categorias}}<a href="{{url}}" class="rounded-full border border-sf-text/15 px-4 py-2 text-sm font-medium text-sf-text hover:bg-sf-primary-soft">{{icon}} {{name}}</a>{{/each}}
  </div>
</section>`,
    css: '',
    queries: [q('categorias', 'categories', 8, { sort: [{ field: 'sortOrder', dir: 'asc' }] })],
  },
  ProductGrid: {
    html: `<section class="mx-auto max-w-6xl px-4 py-12">
  {{#if title}}<h2 class="font-sf-heading text-2xl font-bold text-sf-text sm:text-3xl">{{title}}</h2>{{/if}}
  {{#if subtitle}}<p class="mt-1 text-sm text-sf-muted">{{subtitle}}</p>{{/if}}
  <div class="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
    {{#each productos}}
    <a href="{{url}}" class="overflow-hidden rounded-sf border border-sf-text/10 bg-sf-bg shadow-sm transition hover:shadow-md">
      <div class="aspect-square bg-sf-primary-soft">{{#if imageUrl}}<img src="{{imageUrl}}" alt="{{name}}" class="h-full w-full object-cover">{{/if}}</div>
      <div class="p-3">
        <p class="truncate text-sm font-semibold text-sf-text">{{name}}</p>
        <p class="mt-1 font-bold text-sf-primary">{{money price}}</p>
        <p class="text-xs text-sf-muted">{{bs price}}</p>
      </div>
    </a>
    {{else}}
    <p class="col-span-full text-sm text-sf-muted">Aún no hay productos.</p>
    {{/each}}
  </div>
</section>`,
    css: '',
    queries: [q('productos', 'products', 8, { sort: [{ field: 'createdAt', dir: 'desc' }] })],
  },
  WhatsAppCta: {
    html: `<section class="mx-auto max-w-3xl px-4 py-12 text-center">
  <h2 class="font-sf-heading text-2xl font-bold text-sf-text">{{title}}</h2>
  {{#if store.whatsapp}}<a href="https://wa.me/{{store.whatsapp}}?text={{encode message}}" class="mt-4 inline-flex items-center justify-center rounded-sf bg-[#25D366] px-6 py-3 font-semibold text-white hover:opacity-90">{{label}}</a>{{/if}}
</section>`,
    css: '',
    queries: [],
  },
  Footer: {
    html: `<footer class="bg-sf-dark text-sf-on-dark">
  <div class="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-3">
    <div>
      <p class="font-sf-heading text-xl font-bold">{{brand}}</p>
      {{#if tagline}}<p class="mt-2 max-w-sm text-sm opacity-80">{{tagline}}</p>{{/if}}
    </div>
    <ul class="space-y-2 text-sm">
      {{#each links}}<li><a href="{{href}}" class="opacity-80 transition hover:opacity-100">{{label}}</a></li>{{/each}}
    </ul>
    <div class="space-y-2 text-sm">
      {{#if store.whatsapp}}<a class="block opacity-80 hover:opacity-100" href="https://wa.me/{{store.whatsapp}}">WhatsApp: +{{store.whatsapp}}</a>{{/if}}
      {{#if store.phone}}<p class="opacity-80">Tel: {{store.phone}}</p>{{/if}}
      {{#if showSocial}}{{#each store.social}}<a href="{{url}}" target="_blank" rel="noopener noreferrer" class="block capitalize opacity-80 hover:opacity-100">{{name}}</a>{{/each}}{{/if}}
    </div>
  </div>
  {{#if legal}}<p class="border-t border-white/10 px-4 py-4 text-center text-xs opacity-60">{{legal}}</p>{{/if}}
</footer>`,
    css: '',
    queries: [],
  },
  RateBadge: {
    html: `<div class="mx-auto my-4 w-fit rounded-full bg-sf-primary-soft px-4 py-1.5 text-sm font-semibold text-sf-text">
  {{label}}: Bs {{rate store.rates.USD}}
</div>`,
    css: '',
    queries: [],
  },
  Image: {
    html: `<figure class="mx-auto max-w-5xl px-4 py-6">
  {{#if src}}<img src="{{src}}" alt="{{alt}}" class="w-full rounded-sf object-cover">{{/if}}
  {{#if caption}}<figcaption class="mt-2 text-center text-sm text-sf-muted">{{caption}}</figcaption>{{/if}}
</figure>`,
    css: '',
    queries: [],
  },
};

export const OVERRIDABLE = Object.keys(DEFAULT_TEMPLATES);
