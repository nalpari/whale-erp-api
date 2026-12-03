import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OpenAPIObject } from '@nestjs/swagger';
import { nullableToOpenApi30, nullableViolations } from './document';

type SchemaOrRef = NonNullable<
  NonNullable<OpenAPIObject['components']>['schemas']
>[string];

const docOf = (properties: Record<string, SchemaOrRef>): OpenAPIObject => ({
  openapi: '3.0.0',
  info: { title: 't', version: '1' },
  paths: {},
  components: {
    schemas: {
      Status: { type: 'string', enum: ['A', 'B'] },
      Child: { type: 'object', properties: { id: { type: 'number' } } },
      Level: { type: 'number', enum: [1, 2] },
      Loose: { description: 'type 없음' },
      Row: { type: 'object', properties },
    },
  },
});
const propsOf = (doc: OpenAPIObject) =>
  (doc.components?.schemas?.Row as { properties: Record<string, unknown> })
    .properties;

describe('nullableToOpenApi30 — null 을 받는 칸을 OpenAPI 3.0 규칙에 맞게', () => {
  it('nullable enum 참조(allOf)는 참조 · null 만 받는 string 분기의 anyOf, 설명은 남는다', () => {
    const doc = nullableToOpenApi30(
      docOf({
        status: {
          nullable: true,
          description: '상태',
          allOf: [{ $ref: '#/components/schemas/Status' }],
        },
      }),
    );
    expect(propsOf(doc).status).toEqual({
      description: '상태',
      anyOf: [
        { $ref: '#/components/schemas/Status' },
        { type: 'string', nullable: true, enum: [null] },
      ],
    });
  });

  it('nullable 객체 참조(type: object + allOf)는 null 만 받는 object 분기', () => {
    const doc = nullableToOpenApi30(
      docOf({
        child: {
          type: 'object',
          nullable: true,
          allOf: [{ $ref: '#/components/schemas/Child' }],
        },
      }),
    );
    expect(propsOf(doc).child).toEqual({
      anyOf: [
        { $ref: '#/components/schemas/Child' },
        { type: 'object', nullable: true, enum: [null] },
      ],
    });
  });

  it('nullable 인라인 enum 은 목록에 null 을 더한다 — 이미 있으면 그대로', () => {
    const doc = nullableToOpenApi30(
      docOf({
        kind: { type: 'string', nullable: true, enum: ['X', 'Y'] },
        done: { type: 'string', nullable: true, enum: ['X', null] },
      }),
    );
    expect(propsOf(doc).kind).toEqual({
      type: 'string',
      nullable: true,
      enum: ['X', 'Y', null],
    });
    expect(propsOf(doc).done).toEqual({
      type: 'string',
      nullable: true,
      enum: ['X', null],
    });
  });

  it('null 을 받지 않는 참조 · 그냥 nullable 값 · 배열 안 · 경로의 스키마도 본다', () => {
    const ref = { $ref: '#/components/schemas/Status' };
    const doc = docOf({
      required: { allOf: [ref] },
      text: { type: 'string', nullable: true },
      list: { type: 'array', items: { nullable: true, allOf: [ref] } },
    });
    doc.paths = {
      '/x': {
        get: {
          parameters: [
            {
              name: 'q',
              in: 'query',
              schema: { nullable: true, allOf: [ref] },
            },
          ],
          responses: {},
        },
      },
    };
    nullableToOpenApi30(doc);
    const nullRef = {
      anyOf: [ref, { type: 'string', nullable: true, enum: [null] }],
    };
    expect(propsOf(doc).required).toEqual({ allOf: [ref] });
    expect(propsOf(doc).text).toEqual({ type: 'string', nullable: true });
    expect(propsOf(doc).list).toEqual({ type: 'array', items: nullRef });
    expect(doc.paths['/x'].get?.parameters?.[0]).toEqual({
      name: 'q',
      in: 'query',
      schema: nullRef,
    });
  });

  it('숫자 enum 참조는 number 분기, type 없는 참조 대상은 object 분기', () => {
    const doc = nullableToOpenApi30(
      docOf({
        level: {
          nullable: true,
          allOf: [{ $ref: '#/components/schemas/Level' }],
        },
        loose: {
          nullable: true,
          allOf: [{ $ref: '#/components/schemas/Loose' }],
        },
      }),
    );
    expect(propsOf(doc).level).toEqual({
      anyOf: [
        { $ref: '#/components/schemas/Level' },
        { type: 'number', nullable: true, enum: [null] },
      ],
    });
    expect(propsOf(doc).loose).toEqual({
      anyOf: [
        { $ref: '#/components/schemas/Loose' },
        { type: 'object', nullable: true, enum: [null] },
      ],
    });
  });

  it('두 번 적용해도 그대로다', () => {
    const make = () =>
      docOf({
        status: {
          nullable: true,
          allOf: [{ $ref: '#/components/schemas/Status' }],
        },
        kind: { type: 'string', nullable: true, enum: ['X'] },
      });
    const once = nullableToOpenApi30(make());
    const twice = nullableToOpenApi30(nullableToOpenApi30(make()));
    expect(twice).toEqual(once);
  });

  it('커밋된 openapi.json 에 3.0 이 null 을 받지 못하는 nullable 모양이 남지 않았다', () => {
    // 변환이 모르는 모양(type 없는 nullable · allOf/oneOf 와 함께 쓴 nullable · null 이 빠진 enum)이 DTO 가 늘거나
    // @nestjs/swagger 를 올리며 생기면, `pnpm openapi:export` 로 다시 쓴 커밋본에서 잡는다
    const doc: unknown = JSON.parse(
      readFileSync(join(__dirname, '../../openapi/openapi.json'), 'utf8'),
    );
    expect(nullableViolations(doc as OpenAPIObject)).toEqual([]);
  });

  it('예시 · 기본값 · x- 값 안은 바꾸지 않고, 없는 참조는 던진다', () => {
    const doc = nullableToOpenApi30(
      docOf({
        status: {
          type: 'object',
          example: { nullable: true, enum: ['A'] },
          'x-sample': { nullable: true, enum: ['A'] },
        } as SchemaOrRef,
      }),
    );
    expect(propsOf(doc).status).toEqual({
      type: 'object',
      example: { nullable: true, enum: ['A'] },
      'x-sample': { nullable: true, enum: ['A'] },
    });
    expect(() =>
      nullableToOpenApi30(
        docOf({
          gone: {
            nullable: true,
            allOf: [{ $ref: '#/components/schemas/Gone' }],
          },
        }),
      ),
    ).toThrow('OpenAPI 참조 대상이 없다: #/components/schemas/Gone');
  });

  it('properties 의 필드 이름 default · example 와 응답 default 도 스키마로 본다', () => {
    const ref = { $ref: '#/components/schemas/Status' };
    const doc = docOf({
      default: { nullable: true, allOf: [ref] },
      example: { nullable: true, allOf: [ref] },
    });
    doc.paths = {
      '/x': {
        get: {
          responses: {
            default: {
              description: 'x',
              content: {
                'application/json': {
                  schema: { nullable: true, allOf: [ref] },
                },
              },
            },
          },
        },
      },
    };
    nullableToOpenApi30(doc);
    const nullRef = {
      anyOf: [ref, { type: 'string', nullable: true, enum: [null] }],
    };
    expect(propsOf(doc).default).toEqual(nullRef);
    expect(propsOf(doc).example).toEqual(nullRef);
    expect(nullableViolations(doc)).toEqual([]);
  });

  it('배열 컴포넌트는 null 분기에 items 를 둔다', () => {
    const doc = docOf({
      tags: { nullable: true, allOf: [{ $ref: '#/components/schemas/Tags' }] },
    });
    doc.components!.schemas!.Tags = {
      type: 'array',
      items: { type: 'string' },
    };
    nullableToOpenApi30(doc);
    expect(propsOf(doc).tags).toEqual({
      anyOf: [
        { $ref: '#/components/schemas/Tags' },
        { type: 'array', items: {}, nullable: true, enum: [null] },
      ],
    });
  });

  it('모르는 모양은 조건을 잃지 않게 그대로 두고 nullableViolations 가 찾는다', () => {
    const ref = { $ref: '#/components/schemas/Status' };
    const withAnyOf = {
      nullable: true,
      allOf: [ref],
      anyOf: [{ enum: ['A'] }],
    };
    const external = {
      nullable: true,
      allOf: [{ $ref: 'other.json#/Status' }],
    };
    const doc = nullableToOpenApi30(docOf({ withAnyOf, external }));
    expect(propsOf(doc).withAnyOf).toEqual(withAnyOf);
    expect(propsOf(doc).external).toEqual(external);
    expect(nullableViolations(doc)).toEqual([
      '/components/schemas/Row/properties/withAnyOf',
      '/components/schemas/Row/properties/external',
    ]);
  });

  it('바깥 type 이 참조 대상과 다르면(대상에 type 없음 포함) 제약을 잃지 않게 그대로 둔다', () => {
    const loose = {
      type: 'object',
      nullable: true,
      allOf: [{ $ref: '#/components/schemas/Loose' }],
    };
    const doc = nullableToOpenApi30(docOf({ loose }));
    expect(propsOf(doc).loose).toEqual(loose);
    expect(nullableViolations(doc)).toEqual([
      '/components/schemas/Row/properties/loose',
    ]);
  });

  it('enum 원소 · 링크 값은 데이터라 바꾸지 않는다', () => {
    const doc = docOf({
      shape: {
        type: 'object',
        enum: [{ nullable: true, enum: ['A'] }],
      },
    });
    doc.paths = {
      '/x': {
        get: {
          responses: {
            '200': {
              description: 'x',
              links: { next: { requestBody: { nullable: true, enum: ['A'] } } },
            },
          },
        },
      },
    };
    nullableToOpenApi30(doc);
    expect(propsOf(doc).shape).toEqual({
      type: 'object',
      enum: [{ nullable: true, enum: ['A'] }],
    });
    expect(doc.paths['/x'].get?.responses['200']).toEqual({
      description: 'x',
      links: { next: { requestBody: { nullable: true, enum: ['A'] } } },
    });
  });

  it('참조 옆에 enum 같은 제약 키가 있으면 그대로 두고, 헤더 맵의 x- 이름 안은 바꾼다', () => {
    const ref = { $ref: '#/components/schemas/Status' };
    const narrowed = { nullable: true, allOf: [ref], enum: ['A'] };
    const doc = docOf({ narrowed });
    doc.paths = {
      '/x': {
        get: {
          responses: {
            '200': {
              description: 'x',
              headers: {
                'x-result': { schema: { nullable: true, allOf: [ref] } },
              },
            },
          },
        },
      },
    };
    nullableToOpenApi30(doc);
    expect(propsOf(doc).narrowed).toEqual(narrowed);
    expect(doc.paths['/x'].get?.responses['200']).toEqual({
      description: 'x',
      headers: {
        'x-result': {
          schema: {
            anyOf: [ref, { type: 'string', nullable: true, enum: [null] }],
          },
        },
      },
    });
    expect(nullableViolations(doc)).toEqual([
      '/components/schemas/Row/properties/narrowed',
    ]);
  });

  it('퍼센트 인코딩한 참조를 풀고, 응답 맵의 x- 확장 값은 건너뛰며, 참조 없는 allOf 는 가드가 보지 않는다', () => {
    const encoded = {
      nullable: true,
      allOf: [{ $ref: '#/components/schemas/%53tatus' }],
    };
    const inlineAllOf = {
      type: 'string',
      nullable: true,
      allOf: [{ type: 'string', nullable: true }],
    };
    const doc = docOf({ encoded, inlineAllOf });
    doc.paths = {
      '/x': {
        get: {
          responses: {
            'x-fixture': { nullable: true, enum: ['A'] },
          } as never,
        },
      },
    };
    nullableToOpenApi30(doc);
    expect(propsOf(doc).encoded).toEqual({
      anyOf: [
        { $ref: '#/components/schemas/%53tatus' },
        { type: 'string', nullable: true, enum: [null] },
      ],
    });
    expect(doc.paths['/x'].get?.responses).toEqual({
      'x-fixture': { nullable: true, enum: ['A'] },
    });
    expect(nullableViolations(doc)).toEqual([]);
  });

  it('컴포넌트 parameters · requestBodies 의 이름 default 도 스키마를 품은 항목으로 본다', () => {
    const ref = { $ref: '#/components/schemas/Status' };
    const doc = docOf({});
    doc.components!.parameters = {
      default: {
        name: 'q',
        in: 'query',
        schema: { nullable: true, allOf: [ref] },
      },
    };
    doc.components!.requestBodies = {
      default: {
        content: {
          'application/json': { schema: { nullable: true, allOf: [ref] } },
        },
      },
    };
    nullableToOpenApi30(doc);
    expect(nullableViolations(doc)).toEqual([]);
    expect(doc.components!.parameters.default).toEqual({
      name: 'q',
      in: 'query',
      schema: {
        anyOf: [ref, { type: 'string', nullable: true, enum: [null] }],
      },
    });
  });
});
