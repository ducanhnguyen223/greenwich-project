import assert from 'node:assert/strict';

export async function reviewHeader(base,snapshot) {
  const response=await fetch(base+'/api/handovers/reviews',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(snapshot)
  });
  assert.equal(response.status,201);
  return {'X-Review-Id':(await response.json()).review.id};
}
