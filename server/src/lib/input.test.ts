import { describe, expect, it } from 'vitest';
import { storeOrderSchema } from '@kampusone/contracts';
import { input } from './input';
import {storeQuoteSchema} from './commerce-pricing';
import { AppError } from './errors';

const order={vendorProfileId:'11111111-1111-4111-8111-111111111111',fulfilmentMode:'PICKUP',recipientName:'Ada Student',recipientPhoneE164:'08031234567',items:[{productId:'22222222-2222-4222-8222-222222222222',quantity:1}]};
const labels={recipientName:'Recipient name',recipientPhoneE164:'Recipient phone'};
const context=(value:unknown)=>({req:{json:async()=>value}});
describe('checkout validation response',()=>{
  it('accepts a Nigerian local number and returns its canonical snapshot value',async()=>{
    expect((await input(context(order),storeOrderSchema,labels)).recipientPhoneE164).toBe('+2348031234567');
  });
  it('keeps coupon codes, pickup points, and private notes identical from quote to order',()=>{
    const submitted={...order,vendorNote:'  Wrap separately  ',pickupPointName:'  North gate ',discountCode:'  campus  '};
    const {requestId,...quote}=storeQuoteSchema.parse({...submitted,requestId:'33333333-3333-4333-8333-333333333333'});
    const {quoteId,...details}=storeOrderSchema.parse({...submitted,quoteId:'44444444-4444-4444-8444-444444444444'});
    expect(details).toEqual(quote);
    expect(details).toMatchObject({vendorNote:'Wrap separately',pickupPointName:'North gate',discountCode:'CAMPUS'});
    expect(storeOrderSchema.safeParse({...order,vendorNote:'A'.repeat(501)}).success).toBe(false);
    expect(storeOrderSchema.safeParse({...order,discountCode:'A'.repeat(33)}).success).toBe(false);
  });
  it('names invalid fields in the message and returns their inline error details',async()=>{
    try{await input(context({...order,recipientName:'',recipientPhoneE164:'0803'}),storeOrderSchema,labels);throw Error('Validation should fail');}
    catch(error){expect(error).toBeInstanceOf(AppError);const failure=error as AppError;expect(failure.message).toContain('Recipient name:');expect(failure.message).toContain('Recipient phone:');expect(failure.message).not.toContain('highlighted');expect(failure.details?.fields).toMatchObject({recipientName:expect.any(Array),recipientPhoneE164:expect.any(Array)});}
  });
  it('does not promise highlighted fields in a generic validation failure',async()=>{
    await expect(input(context(null),storeOrderSchema)).rejects.toMatchObject({message:'Some information is missing or invalid. Review your entries and try again.'});
  });
});
