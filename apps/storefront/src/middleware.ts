import { NextRequest, NextResponse } from 'next/server';

import { PROTECTED_ROUTES } from './lib/constants';
import { isTokenExpired } from './lib/helpers/token';
import { SUPPORTED_STOREFRONT_LOCALES } from './lib/helpers/hreflang';

const BACKEND_URL = process.env.MEDUSA_BACKEND_URL;
const PUBLISHABLE_API_KEY = process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY;
const SUPPORTED_LOCALES = new Set<string>(SUPPORTED_STOREFRONT_LOCALES);
const RAW_DEFAULT_REGION = (process.env.NEXT_PUBLIC_DEFAULT_REGION || 'tr').toLowerCase();
const DEFAULT_REGION = SUPPORTED_LOCALES.has(RAW_DEFAULT_REGION) ? RAW_DEFAULT_REGION : 'tr';

const isSensitiveAuthRoute = (path: string) =>
  /^\/(?:[a-z]{2}\/)?(?:login|lock-screen|register|forgot-password|invitations|account|user)(?:\/|$)/i.test(path);

function applySensitiveHeaders(response: NextResponse) {
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  return response;
}

const makeAuthRedirect = (
  req: NextRequest,
  locale: string,
  reason: 'sessionRequired' | 'sessionExpired'
) => {
  // Single Personal Ingress: In DoğruAdres AI4B architecture (#217, #243, #255),
  // there is no standalone customer login. Redirect directly to /personal.
  const redirectUrl = new URL('/personal', req.url);

  redirectUrl.searchParams.set(reason, 'true');

  const response = NextResponse.redirect(redirectUrl);

  if (reason === 'sessionExpired') {
    response.cookies.delete('_medusa_jwt');
  }

  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  response.headers.set('X-Content-Type-Options', 'nosniff');

  return response;
};

const regionMapCache = {
  regionMap: new Map<string, import('@medusajs/types').HttpTypes.StoreRegion>(),
  regionMapUpdated: Date.now()
};

async function getRegionMap(cacheId: string) {
  const { regionMap, regionMapUpdated } = regionMapCache;

  if (!BACKEND_URL) {
    throw new Error(
      'Middleware.ts: Error fetching regions. Did you set up regions in your Medusa Admin and define a MEDUSA_BACKEND_URL environment variable? Note that the variable is no longer named NEXT_PUBLIC_MEDUSA_BACKEND_URL.'
    );
  }

  if (!regionMap.keys().next().value || regionMapUpdated < Date.now() - 3600 * 1000) {
    // We can't use the JS client here because middleware is running on Edge and the client needs a Node environment.
    const { regions } = await fetch(`${BACKEND_URL}/store/regions`, {
      headers: {
        'x-publishable-api-key': PUBLISHABLE_API_KEY!
      },
      next: {
        revalidate: 3600,
        tags: [`regions-${cacheId}`]
      },
      cache: 'force-cache'
    }).then(async response => {
      const json = await response.json();

      if (!response.ok) {
        throw new Error(json.message);
      }

      return json;
    });

    if (!regions?.length) {
      throw new Error('No regions found. Please set up regions in your Medusa Admin.');
    }

    regions.forEach((region: import('@medusajs/types').HttpTypes.StoreRegion) => {
      region.countries?.forEach(c => {
        const code = c.iso_2?.toLowerCase();
        if (code && SUPPORTED_LOCALES.has(code)) {
          regionMapCache.regionMap.set(code, region);
        }
      });
    });

    regionMapCache.regionMapUpdated = Date.now();
  }

  return regionMapCache.regionMap;
}

async function getCountryCode(
  request: NextRequest,
  // Kept for call-site compatibility; locale resolution below does not read the region map.
  _regionMap: Map<string, import('@medusajs/types').HttpTypes.StoreRegion | number>
) {
  void _regionMap;
  try {
    let countryCode: string | undefined;

    const geoCountryCode = (
      request.headers.get('cf-ipcountry') ||
      request.headers.get('x-vercel-ip-country') ||
      request.headers.get('x-country-code')
    )?.toLowerCase();

    const urlCountryCode = request.nextUrl.pathname.split('/')[1]?.toLowerCase();

    if (urlCountryCode && SUPPORTED_LOCALES.has(urlCountryCode)) {
      countryCode = urlCountryCode;
    } else if (geoCountryCode === 'tr') {
      countryCode = 'tr';
    } else if (geoCountryCode && SUPPORTED_LOCALES.has(geoCountryCode)) {
      countryCode = geoCountryCode;
    } else {
      const acceptLang = request.headers.get('accept-language')?.split(',')[0]?.trim().slice(0, 2).toLowerCase();
      if (acceptLang && SUPPORTED_LOCALES.has(acceptLang)) {
        countryCode = acceptLang;
      } else {
        countryCode = 'en';
      }
    }

    return countryCode;
  } catch {
    if (process.env.NODE_ENV === 'development') {
      console.error(
        'Middleware.ts: Error getting the country code. Did you set up regions in your Medusa Admin and define a MEDUSA_BACKEND_URL environment variable? Note that the variable is no longer named NEXT_PUBLIC_MEDUSA_BACKEND_URL.'
      );
    }
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Check protected pages BEFORE public URL exceptions: a dynamic order ID can
  // contain a dot or the words "verify-email" without becoming a public asset.
  // Resolve encoded country prefixes before splitting. A raw /%74r/
  // otherwise bypasses the /tr/ closed-demo guard and can reach SSR.
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname).replace(/\/{2,}/g, '/');
  } catch {
    return new NextResponse(null, {
      status: 400,
      headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive' }
    });
  }
  const urlSegment = decodedPath.split('/')[1];
  if (/^\/(?:personal|organization|platform)(?:\/|$)/i.test(decodedPath)) {
    return NextResponse.next();
  }
  const looksLikeLocale = /^[a-z]{2}$/i.test(urlSegment || '');
  const pathnameWithoutLocale = looksLikeLocale ? decodedPath.replace(/^\/[^/]+/, '') : decodedPath;
  const isProtectedRoute = PROTECTED_ROUTES.some(route => pathnameWithoutLocale.startsWith(route));

  if (isProtectedRoute) {
    const jwtCookie = request.cookies.get('_medusa_jwt');
    const token = jwtCookie?.value;
    const locale = looksLikeLocale ? urlSegment : DEFAULT_REGION;

    if (!jwtCookie) {
      return makeAuthRedirect(request, locale, 'sessionRequired');
    }

    if (token && isTokenExpired(token)) {
      return makeAuthRedirect(request, locale, 'sessionExpired');
    }
  }

  // #243 closed AI4B: deny unapproved Mercur B2C demo commerce routes (catalog,
  // categories, cart, checkout, order), preserving server-side data isolation.
  // The approved corporate welcome page at / and /[locale] is public under #255.
  // Preserve the independently accepted Seller rename 404/200 HTTP contract:
  // /sellers/[handle] is excluded, with native /store/sellers still closed.
  const demoPath = pathnameWithoutLocale.toLowerCase();
  if (/^\/(?:products|categories|collections|cart|checkout|order)(?:\/|$)/.test(demoPath)) {
    // Default or URL-supplied country is not necessarily a configured region.
    // Reuse the existing public region bootstrap, not a new auth mechanism.
    let locale: string | undefined;
    try {
      const cacheId = request.cookies.get('_medusa_cache_id')?.value || crypto.randomUUID();
      const regionMap = await getRegionMap(cacheId);
      locale = looksLikeLocale && regionMap.has(urlSegment.toLowerCase())
        ? urlSegment.toLowerCase()
        : await getCountryCode(request, regionMap);
    } catch {
      // Region service failure never authorizes public B2C demo rendering.
    }
    if (!locale) return new NextResponse(null, {
      status: 503,
      headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive' }
    });
    // #243 closed AI4B: redirect unauthenticated demo route access directly to /personal single ingress (#217, #243, #255)
    const response = NextResponse.redirect(new URL('/personal', request.url), 307);
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    response.headers.set('Referrer-Policy', 'no-referrer');
    return response;
  }
  if (pathname.includes('.')) {
    return NextResponse.next();
  }

  // Auth routes (like email verification) do not depend on store regions or publishable keys
  if (pathname.includes('/auth/verify-email') || pathname.includes('/verify-email')) {
    if (pathname === '/auth/verify-email' || pathname.startsWith('/auth/verify-email/')) {
      const locale = DEFAULT_REGION || 'tr';
      const rewriteUrl = request.nextUrl.clone();
      rewriteUrl.pathname = `/${locale}${pathname}`;
      const response = NextResponse.rewrite(rewriteUrl);
      response.headers.set('Referrer-Policy', 'no-referrer');
      response.headers.set('Cache-Control', 'private, no-store');
      response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
      response.headers.set('X-Content-Type-Options', 'nosniff');
      return response;
    }
    const response = NextResponse.next();
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    response.headers.set('X-Content-Type-Options', 'nosniff');
    return response;
  }

  // A real public password-recovery route exists at both URL shapes.
  // Avoid rewriting Server Action POST requests while preserving no-referrer
  // and no-store on the one-time bearer landing page.
  if (pathname === '/reset-password' || /^\/[a-z]{2}\/reset-password$/i.test(pathname)) {
    const response = NextResponse.next();
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }

  const cacheIdCookie = request.cookies.get('_medusa_cache_id');
  const cacheId = cacheIdCookie?.value || crypto.randomUUID();

  if (looksLikeLocale && /^\/sellers(?:\/|$)/i.test(pathnameWithoutLocale)) {
    return NextResponse.next();
  }

  if (looksLikeLocale && !SUPPORTED_LOCALES.has(urlSegment.toLowerCase())) {
    const restPath = pathnameWithoutLocale === '/' ? '' : pathnameWithoutLocale;
    const queryString = request.nextUrl.search ? request.nextUrl.search : '';
    const redirectUrl = `${request.nextUrl.origin}/en${restPath}${queryString}`;
    const redirectResponse = NextResponse.redirect(redirectUrl, 307);
    if (isSensitiveAuthRoute(decodedPath)) {
      applySensitiveHeaders(redirectResponse);
    }
    return redirectResponse;
  }

  if (looksLikeLocale && cacheIdCookie) {
    const response = NextResponse.next();
    if (isSensitiveAuthRoute(decodedPath)) {
      applySensitiveHeaders(response);
    }
    return response;
  }

  const response = NextResponse.next();

  if (!cacheIdCookie) {
    response.cookies.set('_medusa_cache_id', cacheId, {
      maxAge: 60 * 60 * 24
    });
  }

  const regionMap = await getRegionMap(cacheId);
  const countryCode = regionMap && (await getCountryCode(request, regionMap));
  const urlHasCountryCode = countryCode && pathname.split('/')[1].includes(countryCode);

  if (!urlHasCountryCode && countryCode) {
    const redirectPath = pathname === '/' ? '' : pathname;
    const queryString = request.nextUrl.search ? request.nextUrl.search : '';
    const redirectUrl = `${request.nextUrl.origin}/${countryCode}${redirectPath}${queryString}`;
    const redirectResponse = NextResponse.redirect(redirectUrl, 307);
    if (isSensitiveAuthRoute(decodedPath)) {
      applySensitiveHeaders(redirectResponse);
    }
    return redirectResponse;
  }

  if (isSensitiveAuthRoute(decodedPath)) {
    applySensitiveHeaders(response);
  }

  return response;
}

export const config = {
  matcher: [
    '/((?!api(?:/|$)|personal(?:/|$)|organization(?:/|$)|platform(?:/|$)|_next/static|_next/image|favicon.ico|images|assets|png|svg|jpg|jpeg|gif|webp).*)'
  ]
};
