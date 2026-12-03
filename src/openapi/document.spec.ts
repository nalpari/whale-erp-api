import { OpenAPIObject } from '@nestjs/swagger';
import { nullableToOpenApi30 } from './document';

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
});
