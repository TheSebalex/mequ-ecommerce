import { RenderTree } from '@ecom/storefront-blocks';
import { Offline, Shell } from './Shell.jsx';

export default function CraftPage({ store, offline, tree, blockData, customBlocks, urlParams, seo }) {
  if (offline || !store) return <Offline />;
  return (
    <Shell store={store} blockData={blockData} customBlocks={customBlocks} urlParams={urlParams} seo={seo}>
      <RenderTree tree={tree} />
    </Shell>
  );
}
