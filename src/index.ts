import { Request, Response, NextFunction, RequestHandler } from 'express';
import * as sf from 'http-structured-fields';
import { error as problem } from 'rfc9457';

type AcceptAvailableItem = ReturnType<typeof sf.itemConstruct>;

type NotAcceptableContext = {
  headerValue?: string;
  runtimeMediaTypes: string[];
  supportedLanguages: string[];
  supportedEncodings: string[];
  supportedCharsets: string[];
};

type DynamicAcceptAvailableOptions = {
  supportedLanguages?: string[];
  supportedEncodings?: string[];
  supportedCharsets?: string[];
  onNotAcceptable?: (req: Request, res: Response, context: NotAcceptableContext) => void;
};

function createAcceptAvailableMediaItem(mediaType: string): AcceptAvailableItem {
  return sf.itemConstruct(sf.token(mediaType), [['type', sf.string('media')]]);
}

function createAcceptAvailableEncodingItem(encoding: string): AcceptAvailableItem {
  return sf.itemConstruct(sf.token(encoding), [['type', sf.string('enc')]]);
}

function createAcceptAvailableLanguageItem(languageTag: string): AcceptAvailableItem {
  return sf.itemConstruct(sf.string(languageTag), [['type', sf.string('lang')]]);
}

function createAcceptAvailableCharsetItem(charset: string): AcceptAvailableItem {
  return sf.itemConstruct(sf.token(charset), [['type', sf.string('charset')]]);
}

export function buildAcceptAvailableHeader(
  req: Request,
  runtimeMediaTypes: string[],
  supportedLanguages: string[] = [],
  supportedEncodings: string[] = ['gzip', 'deflate', 'br'],
  supportedCharsets: string[] = []
): string | undefined {
  const dynamicList: AcceptAvailableItem[] = [];

  if (runtimeMediaTypes.length > 0) {
    dynamicList.push(...runtimeMediaTypes.map(createAcceptAvailableMediaItem));
  }

  const languageFail =
    supportedLanguages.length > 0 &&
    req.header('accept-language') !== undefined &&
    !req.acceptsLanguages(supportedLanguages);

  if (languageFail) {
    dynamicList.push(...supportedLanguages.map(createAcceptAvailableLanguageItem));
  }

  const charsetFail =
    supportedCharsets.length > 0 &&
    req.header('accept-charset') !== undefined &&
    !req.acceptsCharsets(supportedCharsets);

  if (charsetFail) {
    dynamicList.push(...supportedCharsets.map(createAcceptAvailableCharsetItem));
  }

  supportedEncodings.forEach((encoding: string) => {
    if (req.acceptsEncodings(encoding)) {
      dynamicList.push(createAcceptAvailableEncodingItem(encoding));
    }
  });

  return dynamicList.length > 0 ? sf.serializeList(dynamicList) : undefined;
}

/**
 * Global or route-level middleware that dynamically inspects 
 * res.format() handlers at runtime to build Accept-Available metadata.
 */
export function dynamicAcceptAvailable(options: DynamicAcceptAvailableOptions = {}): RequestHandler {
  const supportedLanguages = options.supportedLanguages ?? [];
  const supportedEncodings = options.supportedEncodings ?? ['gzip', 'deflate', 'br'];
  const supportedCharsets = options.supportedCharsets ?? [];

  return (req: Request, res: Response, next: NextFunction): void => {
    const originalFormat = res.format.bind(res);

    res.format = (formatObject: Record<string, () => void>): Response => {
      const runtimeMediaTypes: string[] = Object.keys(formatObject);

      const mediaMatch = req.accepts(runtimeMediaTypes);
      const languageMatch =
        supportedLanguages.length > 0
          ? req.acceptsLanguages(supportedLanguages)
          : true;
      const charsetMatch =
        supportedCharsets.length > 0
          ? req.acceptsCharsets(supportedCharsets)
          : true;

      if (mediaMatch && languageMatch && charsetMatch) {
        return originalFormat(formatObject);
      }

      res.status(406);
      const varyFields = ['Accept', 'Accept-Language', 'Accept-Encoding'];
      if (supportedCharsets.length > 0) {
        varyFields.push('Accept-Charset');
      }
      res.set('Vary', varyFields.join(', '));

      const headerValue = buildAcceptAvailableHeader(
        req,
        runtimeMediaTypes,
        supportedLanguages,
        supportedEncodings,
        supportedCharsets
      );

      try {
        if (headerValue) {
          res.set('Accept-Available', headerValue);
        }
      } catch (err) {
        console.error('Failed to serialize dynamic Accept-Available header:', err);
      }

      if (options.onNotAcceptable) {
        options.onNotAcceptable(req, res, {
          headerValue,
          runtimeMediaTypes,
          supportedLanguages,
          supportedEncodings,
          supportedCharsets
        });
      }

      if (!res.headersSent && !res.writableEnded) {
        return res
          .type('application/problem+json')
          .send(
            problem
              .notAcceptable('No acceptable representation available.')
              .toJSON()
          );
      }

      return res;
    };

    next();
  };
}
