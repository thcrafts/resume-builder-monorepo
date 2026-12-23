/**
 * The web app next to this API, for things only it does. The dev server
 * serves https on 5173 next to the API on 3001, and the web sign-in lives
 * under the origin the browser normally uses (localhost, not 127.0.0.1), so
 * a link to http://127.0.0.1:5173 failed or landed on the login page.
 */
export function webAppUrl(apiBaseUrl: string, path: string): string {
  try {
    const url = new URL(apiBaseUrl);
    if (url.port === '3001') {
      url.port = '5173';
      url.protocol = 'https:';
    }
    if (url.hostname === '127.0.0.1' || url.hostname === '[::1]') url.hostname = 'localhost';
    url.pathname = path;
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return `https://localhost:5173${path}`;
  }
}
