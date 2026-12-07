#include "components/download/internal/common/sade_schedule_policy.h"

#include <array>
#include <cassert>
#include <iostream>
#include <limits>
#include <vector>

using download::sade::Coverage;
using download::sade::CanDispatch;
using download::sade::Owner;
using download::sade::RateImproved;
using download::sade::SelectOffset;

int main() {
  constexpr int64_t mib = 1024 * 1024;
  constexpr std::array single{Owner{0, true}};
  assert(SelectOffset(single, {}, 8 * mib, 64 * mib) == 36 * mib);
  assert(!SelectOffset(single, {}, 61 * mib, 64 * mib));
  assert(!SelectOffset(single, {}, 65 * mib, 64 * mib));
  assert(!SelectOffset(single, {}, -1, 64 * mib));

  constexpr std::array pending{Owner{0, true}, Owner{36 * mib, false}};
  assert(SelectOffset(pending, {}, 8 * mib, 64 * mib) == 22 * mib);
  constexpr std::array tail{Owner{0, false}, Owner{36 * mib, true}};
  constexpr std::array sparse{Coverage{0, 18 * mib},
                              Coverage{36 * mib, 4 * mib}};
  assert(SelectOffset(tail, sparse, 22 * mib, 64 * mib) == 52 * mib);
  constexpr std::array overlap{Coverage{0, 19 * mib},
                               Coverage{18 * mib, mib}};
  assert(!SelectOffset(tail, overlap, 19 * mib, 64 * mib));
  constexpr std::array duplicates{Owner{0, true}, Owner{0, true}};
  assert(!SelectOffset(duplicates, {}, 0, 64 * mib));

  constexpr int64_t huge = std::numeric_limits<int64_t>::max();
  assert(SelectOffset(single, {}, huge - 16 * mib, huge) == huge - 8 * mib);

  std::vector<Owner> owners{{0, true}};
  for (size_t i = 1; i < download::sade::kMaxRequests; ++i) {
    const auto offset = SelectOffset(owners, {}, 0, 4 * 1024 * mib);
    assert(offset.has_value());
    owners.push_back({*offset, true});
    std::ranges::sort(owners, {}, &Owner::offset);
  }
  assert(owners.size() == 32);
  assert(!CanDispatch(32, 31));
  owners.back().active = false;
  assert(CanDispatch(31, 31));
  const auto replacement = SelectOffset(owners, {}, 0, 4 * 1024 * mib);
  assert(replacement.has_value());
  assert(std::ranges::none_of(owners, [replacement](const Owner& owner) {
    return owner.offset == *replacement;
  }));
  owners.push_back({*replacement, true});
  assert(owners.size() == 33);
  assert(CanDispatch(8, 127));
  assert(!CanDispatch(8, 128));
  assert(!RateImproved(1600, 1700, 8));
  assert(RateImproved(1600, 1701, 8));
  assert(!RateImproved(1600, 1625, 32));
  assert(RateImproved(1600, 1650, 32));
  assert(!RateImproved(huge, huge, 32));
  assert(!RateImproved(0, 1024, 1));
  std::cout << "SADE native schedule policy assertions passed\n";
}
