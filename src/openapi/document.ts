import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

/**
 * Swagger 문서를 만드는 한 곳. 개발 서버의 /docs-json 과 `pnpm openapi:export` 가
 * 같은 함수를 써야 커밋된 openapi/openapi.json 이 서버 문서와 같다.
 */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Whale ERP API')
    .setDescription('품목과 재고 이동을 다루는 ERP API')
    .setVersion('0.0.1')
    // 전역으로 걸지 않는다. 전역 요구를 두면 로그인·갱신처럼 토큰을
    // 발급하는 @Public() 라우트까지 "토큰이 필요하다"고 표시되어,
    // 생성된 클라이언트가 로그인에 Authorization 헤더를 붙인다.
    // 보호되는 컨트롤러에 @ApiBearerAuth() 를 붙여 표시한다.
    .addBearerAuth()
    .build();
  return nullableToOpenApi30(SwaggerModule.createDocument(app, config));
}

type Schema = Record<string, unknown>;

// 예시 · 기본값 · 허용 값 목록 · 링크 · 확장 값은 스키마가 아니라 데이터다 — 들어가지 않는다(스키마 자신의 enum 은 visit 이 본다)
const DATA_KEYS = new Set(['example', 'examples', 'default', 'enum', 'links']);
// 이 키의 값은 이름 → 스키마(응답 · 헤더 · 미디어 타입 · 컴포넌트 파라미터 · 요청 본문) 맵이다(배열이면 그냥 목록). 그 안의 키(필드 이름 `default` · 응답 `default` · 헤더
// `x-…` 등)는 데이터 · 확장 키가 아니다
const MAP_KEYS = new Set([
  'properties',
  'schemas',
  'responses',
  'headers',
  'content',
  'parameters',
  'requestBodies',
]);
// 참조와 함께 있어도 값의 범위를 바꾸지 않는 설명 키 — 이것만 있을 때 바꾼다. enum 같은 제약 키가 함께 있으면 null 분기와
// 맞지 않아(바깥 enum 이 null 을 막는다) 그대로 둔다
const NOTE_KEYS = new Set([
  'description',
  'title',
  'readOnly',
  'writeOnly',
  'deprecated',
  'example',
  'examples',
  'externalDocs',
]);
const COMPONENT_REF = /^#\/components\/schemas\/([^/]+)$/;

/** 스키마가 올 수 있는 곳을 깊이 우선으로 따라가며 visit 이 돌려준 값으로 바꾼다(자식 먼저). */
function walk(
  node: unknown,
  visit: (o: Schema, path: string) => unknown,
  path = '',
  isMap = false,
  parentKey = '',
): unknown {
  if (Array.isArray(node))
    return node.map((x, i) => walk(x, visit, `${path}/${i}`));
  if (!node || typeof node !== 'object') return node;
  const o = node as Schema;
  for (const key of Object.keys(o)) {
    // 맵 안에서도 응답 맵의 x- 는 확장 값이다(헤더 맵의 x- 는 헤더 이름이라 들어간다)
    const extension =
      key.startsWith('x-') && (!isMap || parentKey === 'responses');
    if (extension || (!isMap && DATA_KEYS.has(key))) continue;
    const childIsMap = !isMap && MAP_KEYS.has(key);
    o[key] = walk(o[key], visit, `${path}/${key}`, childIsMap, key);
  }
  return isMap ? o : visit(o, path);
}

/**
 * null 을 받는 칸을 OpenAPI 3.0 규칙에 맞게 고친다. 문서를 제자리에서 바꾸고 돌려준다.
 *
 * 3.0.3 에서 `nullable: true` 는 같은 스키마의 `type` 에 null 을 더할 뿐, `allOf` 로 끌어온 스키마나 `enum` 목록은 그대로
 * 적용된다. 그래서 @nestjs/swagger 가 만드는 두 모양은 엄격한 검증기에서 null 응답을 거부한다(PR-Agent, api #334).
 * - `{ nullable: true, allOf: [{ $ref }] }` — enum · 객체 DTO 를 가리키는 칸(`enumName` · 중첩 DTO). 참조한 스키마가 null 을
 *   받지 않는다 → `anyOf: [{ $ref }, null 만 받는 분기]`. 이름 있는 스키마를 그대로 가리켜 생성 타입은 뜻이 같다
 *   (openapi-typescript 가 enum 참조는 `X | (null)`, 객체 참조는 `X | (never | null)` 로 쓴다).
 * - `{ type, nullable: true, enum: [...] }` — enumName 없는 인라인 enum. 목록에 null 이 없다 → 목록 끝에 null 을 더한다.
 * null 만 받는 분기는 참조한 컴포넌트의 type 을 적는다 — type 없는 nullable 은 3.0.3 에서 효과가 없다. type 이 없는 컴포넌트는
 * object 로, 배열이면 items 를 함께 둔다. oneOf 가 아니라 anyOf 다 — 참조한 스키마가 나중에 null 을 받게 돼도 두 분기가
 * 겹쳐 깨지지 않게. 이미 바꾼 문서에 다시 적용해도 그대로다.
 * 모르는 모양(로컬 컴포넌트가 아닌 참조 · 설명 키 말고 다른 키(enum · anyOf 등)와 함께 쓴 경우 · 바깥 type 이 참조 대상의
 * type 과 다른 경우)은
 * 조건을 잃지 않게 건드리지 않는다 —
 * `nullableViolations` 가 찾아 테스트가 알린다. 로컬 컴포넌트를 가리키는데 대상이 없으면 문서가 깨진 것이라 던진다.
 */
export function nullableToOpenApi30(doc: OpenAPIObject): OpenAPIObject {
  const schemas = (doc.components?.schemas ?? {}) as Record<string, Schema>;
  const nullBranch = (ref: string, outerType: unknown): Schema | undefined => {
    const m = COMPONENT_REF.exec(ref);
    if (!m) return undefined;
    // URI 프래그먼트의 퍼센트 인코딩, JSON Pointer 이스케이프(~1 = /, ~0 = ~) 순으로 푼다
    const name = decodeURIComponent(m[1])
      .replace(/~1/g, '/')
      .replace(/~0/g, '~');
    const target = schemas[name];
    if (!target) throw new Error(`OpenAPI 참조 대상이 없다: ${ref}`);
    // 바깥 type 을 떼도 제약이 줄지 않을 때만 바꾼다 — 참조 대상이 같은 type 을 가질 때(또는 바깥에 type 이 없을 때)
    if (outerType !== undefined && outerType !== target.type) return undefined;
    const type = target.type ?? 'object';
    return type === 'array'
      ? { type, items: {}, nullable: true, enum: [null] }
      : { type, nullable: true, enum: [null] };
  };
  const fix = (o: Schema): unknown => {
    if (o.nullable !== true) return o;
    const allOf = o.allOf as Schema[] | undefined;
    if (
      allOf?.length === 1 &&
      typeof allOf[0].$ref === 'string' &&
      Object.keys(o).every(
        (k) =>
          ['allOf', 'nullable', 'type'].includes(k) ||
          NOTE_KEYS.has(k) ||
          k.startsWith('x-'),
      )
    ) {
      const branch = nullBranch(allOf[0].$ref, o.type);
      if (!branch) return o;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { allOf: _allOf, nullable: _nullable, type: _type, ...rest } = o;
      return { ...rest, anyOf: [allOf[0], branch] };
    }
    if (Array.isArray(o.enum) && !o.enum.includes(null))
      o.enum = [...(o.enum as unknown[]), null];
    return o;
  };
  walk(doc.paths, fix, '/paths');
  walk(doc.components, fix, '/components');
  return doc;
}

/**
 * 3.0 이 null 을 받지 못하는 nullable 모양이 남은 곳(경로)을 찾는다 — type 이 없거나, 참조를 끌어온 allOf 와 함께 쓰였거나,
 * enum 에 null 이 없다. 예시 · 기본값 안은 보지 않는다(nullableToOpenApi30 과 같은 순회).
 */
export function nullableViolations(doc: OpenAPIObject): string[] {
  const bad: string[] = [];
  const check = (o: Schema, path: string): Schema => {
    if (
      o.nullable === true &&
      (typeof o.type !== 'string' ||
        // 참조를 끌어온 allOf — 참조한 스키마가 null 을 받지 않는다
        (Array.isArray(o.allOf) &&
          (o.allOf as Schema[]).some((x) => typeof x?.$ref === 'string')) ||
        (Array.isArray(o.enum) && !o.enum.includes(null)))
    )
      bad.push(path);
    return o;
  };
  walk(doc.paths, check, '/paths');
  walk(doc.components, check, '/components');
  return bad;
}
