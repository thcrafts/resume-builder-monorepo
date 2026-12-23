import { messageFromBody } from './api-error';

describe('messageFromBody', () => {
  it('reads Nest messages, single or several', () => {
    expect(messageFromBody({ message: 'Resume not found' })).toBe(
      'Resume not found',
    );
    expect(
      messageFromBody({ message: ['a is required', 'b is too long'] }),
    ).toBe('a is required, b is too long');
  });

  it('reads request validation errors', () => {
    expect(
      messageFromBody({
        formErrors: [],
        fieldErrors: {
          downloadFolder: ['Invalid input: expected string, received object'],
        },
      }),
    ).toBe('downloadFolder: Invalid input: expected string, received object');
  });

  it('returns undefined when there is no reason', () => {
    expect(messageFromBody(undefined)).toBeUndefined();
    expect(messageFromBody('oops')).toBeUndefined();
    expect(messageFromBody({ message: '  ' })).toBeUndefined();
  });
});

import { filenameFromContentDisposition } from './sanitize-filename';

describe('filenameFromContentDisposition', () => {
  it('prefers the UTF-8 form, then quoted and unquoted names', () => {
    expect(
      filenameFromContentDisposition(
        `attachment; filename="Eric Wang.pdf"; filename*=UTF-8''%C3%89ric%20Wang.pdf`,
      ),
    ).toBe('Éric Wang.pdf');
    expect(
      filenameFromContentDisposition('attachment; filename="Resume.pdf"'),
    ).toBe('Resume.pdf');
    expect(
      filenameFromContentDisposition('attachment; filename=Resume.pdf'),
    ).toBe('Resume.pdf');
    expect(filenameFromContentDisposition(undefined)).toBeNull();
  });
});
