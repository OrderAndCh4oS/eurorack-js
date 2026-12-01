import { defineParams } from '@sveltejs/kit/params';

export const params = defineParams({
    policy(slug) {
        if (slug === 'privacy-policy' || slug === 'terms-of-service') return slug;
    }
});
