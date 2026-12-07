import CraftPage from '../components/CraftPage.jsx';
import { loadCraftPage } from '../lib/pages.js';
import { withStore } from '../lib/store.js';

export const getServerSideProps = withStore(({ ctx }) => loadCraftPage(ctx, '/'));
export default CraftPage;
