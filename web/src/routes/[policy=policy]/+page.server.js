import legal from '../../../.generated/legal.json';

export const prerender = true;
export const csr = false;
export const entries = () => Object.keys(legal.pages).map(policy => ({ policy }));

export function load({ params }) {
    return { ...legal.pages[params.policy], navigation: legal.navigation, sidebar: legal.sidebar };
}
