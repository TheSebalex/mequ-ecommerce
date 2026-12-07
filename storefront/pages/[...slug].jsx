// Páginas propias que el comerciante crea en el editor (/nosotros, /promo-navidad…).
import CraftPage from '../components/CraftPage.jsx';
import { loadCraftPage } from '../lib/pages.js';
import { withStore } from '../lib/store.js';

export const getServerSideProps = withStore(({ ctx }) => loadCraftPage(ctx, `/${[].concat(ctx.params.slug).join('/')}`));
export default CraftPage;
